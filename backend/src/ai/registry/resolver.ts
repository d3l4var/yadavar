/**
 * PS1 — the registry's pure core.
 *
 * Everything here is a decision, not an I/O call: what data class a capability
 * implies, whether a candidate model may be used at all, and which candidate
 * wins. Keeping it pure is what lets the contract tests run without a provider,
 * without a database and without a network — which is the whole point of PS1.
 *
 * Architectural rule: nothing in this file knows about notes, tasks, planning or
 * calendar. A capability and a data class go in; a model goes out.
 */

export type AiCapability =
  | 'SUMMARY'
  | 'SUGGESTED_LABELS'
  | 'SUGGESTED_ACTIONS'
  | 'SEMANTIC_INDEX'
  | 'PLANNING'
  | 'TOOL_CALLING'
  | 'VISION'
  | 'EMBEDDING'
  | 'BACKGROUND_EXECUTION';

export type AiDataClass = 'PUBLIC' | 'STANDARD' | 'PRIVATE_LOCAL_ONLY';
export type ProviderKind = 'LOCAL' | 'EXTERNAL';
export type CapabilitySupport = 'NATIVE' | 'PROMPTED' | 'UNSUPPORTED';

/** A candidate as the resolver sees it: flattened, no Prisma types. */
export interface ModelCandidate {
  model_id: string;
  model_code: string;
  provider_id: string;
  provider_code: string;
  provider_kind: ProviderKind;
  provider_enabled: boolean;
  model_enabled: boolean;
  model_status: 'ACTIVE' | 'DEPRECATED' | 'RETIRED';
  /** The capability this row declares — one row per (model, capability). */
  capability: AiCapability;
  support: CapabilitySupport;
  quality_tier: number;
  /** null = unknown; the caller decides whether unknown is acceptable. */
  max_input_tokens: number | null;
  context_window: number;
  cost_input_per_1k: number;
  cost_output_per_1k: number;
  /** Set only for the fallback position in a rule. */
  role: 'PREFERRED' | 'FALLBACK';
  max_cost_per_call: number | null;
}

export interface ResolveRequest {
  capability: AiCapability;
  data_class: AiDataClass;
  /** Rough size of the payload; a candidate whose window is smaller is skipped. */
  estimated_input_tokens?: number;
  /** Entitlement facts, resolved by the caller (never read from the DB here). */
  allows_external: boolean;
  allowed_capabilities: AiCapability[];
}

export type RejectReason =
  | 'PROVIDER_DISABLED'
  | 'MODEL_DISABLED'
  | 'MODEL_RETIRED'
  | 'CAPABILITY_UNSUPPORTED'
  | 'EXTERNAL_NOT_ENTITLED'
  | 'EXTERNAL_FORBIDDEN_FOR_DATA_CLASS'
  | 'CONTEXT_TOO_SMALL'
  | 'COST_ABOVE_RULE_LIMIT'
  | 'CAPABILITY_NOT_IN_PLAN';

export type ResolveOutcome =
  | { ok: true; chosen: ModelCandidate; rejected: Array<{ model_code: string; reason: RejectReason }> }
  | { ok: false; reason: RejectReason | 'NO_CAPABLE_MODEL'; rejected: Array<{ model_code: string; reason: RejectReason }> };

/**
 * PS1 decision (open decision #2 in the spec): PRIVATE_LOCAL_ONLY is a hard
 * rule, not a preference. A private note may never be routed to an external
 * provider even if the account is entitled to one, because "entitled" is about
 * billing and this is about privacy.
 */
export function externalAllowedFor(dataClass: AiDataClass): boolean {
  return dataClass !== 'PRIVATE_LOCAL_ONLY';
}

/** The first gate: is this candidate usable for this request at all? */
export function rejectReason(candidate: ModelCandidate, request: ResolveRequest): RejectReason | null {
  if (!request.allowed_capabilities.includes(request.capability)) return 'CAPABILITY_NOT_IN_PLAN';
  if (!candidate.provider_enabled) return 'PROVIDER_DISABLED';
  if (!candidate.model_enabled) return 'MODEL_DISABLED';
  if (candidate.model_status === 'RETIRED') return 'MODEL_RETIRED';
  if (candidate.support === 'UNSUPPORTED') return 'CAPABILITY_UNSUPPORTED';

  if (candidate.provider_kind === 'EXTERNAL') {
    if (!externalAllowedFor(request.data_class)) return 'EXTERNAL_FORBIDDEN_FOR_DATA_CLASS';
    if (!request.allows_external) return 'EXTERNAL_NOT_ENTITLED';
  }

  if (request.estimated_input_tokens !== undefined) {
    const window = candidate.max_input_tokens ?? candidate.context_window;
    if (window < request.estimated_input_tokens) return 'CONTEXT_TOO_SMALL';
  }

  if (candidate.max_cost_per_call !== null) {
    const estimate = estimateCost(candidate, request.estimated_input_tokens ?? 0);
    if (estimate > candidate.max_cost_per_call) return 'COST_ABOVE_RULE_LIMIT';
  }

  return null;
}

/** Deterministic cost estimate: input tokens plus a conservative output guess. */
export function estimateCost(candidate: ModelCandidate, inputTokens: number, outputTokens = 0): number {
  const cost = (inputTokens / 1000) * candidate.cost_input_per_1k + (outputTokens / 1000) * candidate.cost_output_per_1k;
  return Number(cost.toFixed(6));
}

/**
 * Ordering, in priority order:
 *   1. PREFERRED before FALLBACK (the rule's own intent)
 *   2. LOCAL before EXTERNAL (privacy and cost both favour it)
 *   3. higher quality_tier
 *   4. NATIVE before PROMPTED
 *   5. cheaper input cost
 *   6. model_code — a stable tie-break, so the same inputs always resolve the
 *      same way and a test can assert it.
 */
export function compareCandidates(a: ModelCandidate, b: ModelCandidate): number {
  if (a.role !== b.role) return a.role === 'PREFERRED' ? -1 : 1;
  if (a.provider_kind !== b.provider_kind) return a.provider_kind === 'LOCAL' ? -1 : 1;
  if (a.quality_tier !== b.quality_tier) return b.quality_tier - a.quality_tier;
  if (a.support !== b.support) return a.support === 'NATIVE' ? -1 : 1;
  if (a.cost_input_per_1k !== b.cost_input_per_1k) return a.cost_input_per_1k - b.cost_input_per_1k;
  return a.model_code < b.model_code ? -1 : a.model_code > b.model_code ? 1 : 0;
}

/** The resolver's whole decision, pure: candidates in, one model or a reason out. */
export function resolveModel(candidates: ModelCandidate[], request: ResolveRequest): ResolveOutcome {
  const rejected: Array<{ model_code: string; reason: RejectReason }> = [];
  const usable: ModelCandidate[] = [];

  for (const candidate of candidates) {
    const reason = rejectReason(candidate, request);
    if (reason) rejected.push({ model_code: candidate.model_code, reason });
    else usable.push(candidate);
  }

  if (!usable.length) {
    // Report the most informative reason: an entitlement problem explains more
    // than "nothing left", and the caller maps it to a 403/422.
    const priority: RejectReason[] = [
      'CAPABILITY_NOT_IN_PLAN',
      'EXTERNAL_FORBIDDEN_FOR_DATA_CLASS',
      'EXTERNAL_NOT_ENTITLED',
      'CONTEXT_TOO_SMALL',
      'COST_ABOVE_RULE_LIMIT',
      'CAPABILITY_UNSUPPORTED',
      'MODEL_RETIRED',
      'MODEL_DISABLED',
      'PROVIDER_DISABLED',
    ];
    const first = priority.find((reason) => rejected.some((entry) => entry.reason === reason));
    return { ok: false, reason: first ?? 'NO_CAPABLE_MODEL', rejected };
  }

  const chosen = [...usable].sort(compareCandidates)[0];
  return { ok: true, chosen, rejected };
}

/**
 * Which data class a request carries. A note's privacy level maps onto it, so
 * the mapping lives here rather than in the notes module — the registry owns the
 * vocabulary, the caller only reports facts.
 */
export function dataClassForNote(privacyLevel: string): AiDataClass {
  if (privacyLevel === 'PRIVATE') return 'PRIVATE_LOCAL_ONLY';
  if (privacyLevel === 'PUBLIC') return 'PUBLIC';
  return 'STANDARD';
}
