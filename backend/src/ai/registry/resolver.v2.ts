/**
 * PS1.5 — the revision-based resolver core (pure).
 *
 * PS1's resolver asked "which model does the rule name?". This one asks the
 * question the normative spec asks: "which *verified revision* satisfies this
 * profile's hard requirements for this data class and budget?".
 *
 * Two axes are deliberately separate, because conflating them is how a stale
 * capability silently keeps serving traffic:
 *
 *   support_level        — can the model do it at all (SUPPORTED/PARTIAL/…)
 *   verification_status  — is that claim still evidenced (VERIFIED/STALE/…)
 *
 * A hard requirement needs both, plus a score above the threshold when one is
 * declared. Anything unknown is treated as unsupported: an unverified claim is
 * not a capability.
 *
 * Pure: no database, no clock (the caller passes `now`), no provider.
 */

import type { AiDataClass, AiCapability } from './resolver';

export type SupportLevel = 'SUPPORTED' | 'PARTIAL' | 'UNSUPPORTED' | 'UNKNOWN';
export type VerificationStatus = 'UNVERIFIED' | 'TESTING' | 'VERIFIED' | 'STALE' | 'REVOKED';
export type RevisionStatus = 'DRAFT' | 'TESTING' | 'VERIFIED' | 'SUSPENDED' | 'DEPRECATED' | 'RETIRED';
export type HealthState = 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';

export interface Assertion {
  capability_key: string;
  support_level: SupportLevel;
  verification_status: VerificationStatus;
  quality_score: number | null;
  quality_threshold: number | null;
  verified_at: Date | null;
  expires_at: Date | null;
}

export interface RevisionCandidate {
  revision_id: string;
  model_id: string;
  model_code: string;
  provider_id: string;
  provider_code: string;
  provider_kind: 'LOCAL' | 'EXTERNAL';
  provider_active: boolean;
  model_enabled: boolean;
  revision_status: RevisionStatus;
  adapter_id: string;
  adapter_contract_version: string;
  context_window: number | null;
  max_output_tokens: number | null;
  /** null = no pricing record: cost is UNKNOWN, never zero. */
  cost_input_per_1k: number | null;
  cost_output_per_1k: number | null;
  health: HealthState;
  data_policy: Record<string, unknown> | null;
  assertions: Assertion[];
}

export interface Requirement {
  capability_key: string;
  minimum_support: SupportLevel;
  minimum_score: number | null;
}

export interface SelectionConstraints {
  data_class: AiDataClass;
  allows_external: boolean;
  /** From the profile's hard_constraints; undefined = the profile does not restrict. */
  allowed_data_classes?: AiDataClass[];
  estimated_input_tokens?: number;
  /** Registry setting; null means "policy not decided" → fail closed. */
  required_data_properties: string[];
  now: Date;
}

export type SelectionFailure =
  | 'NO_ELIGIBLE_MODEL'
  | 'CAPABILITY_UNVERIFIED'
  | 'DATA_POLICY_MISMATCH'
  | 'PROVIDER_SUSPENDED'
  | 'REGISTRY_STALE'
  | 'BUDGET_UNAVAILABLE'
  | 'CONTEXT_TOO_SMALL';

export type SelectionOutcome =
  | { ok: true; chosen: RevisionCandidate; score: number; rejected: Array<{ revision_id: string; reason: SelectionFailure }> }
  | { ok: false; reason: SelectionFailure; rejected: Array<{ revision_id: string; reason: SelectionFailure }> };

const SUPPORT_RANK: Record<SupportLevel, number> = { UNKNOWN: 0, UNSUPPORTED: 0, PARTIAL: 1, SUPPORTED: 2 };

/** Is this assertion usable as evidence right now? */
export function assertionIsUsable(assertion: Assertion, now: Date): boolean {
  if (assertion.verification_status !== 'VERIFIED') return false;
  if (assertion.verified_at === null) return false;
  if (assertion.expires_at !== null && assertion.expires_at.getTime() <= now.getTime()) return false;
  return true;
}

/** Does one requirement hold for this revision? Returns the failure if not. */
export function requirementFailure(
  revision: RevisionCandidate,
  requirement: Requirement,
  now: Date,
): SelectionFailure | null {
  const assertion = revision.assertions.find((entry) => entry.capability_key === requirement.capability_key);
  // No assertion at all is not "unsupported", it is "unverified" — the difference
  // is what tells an operator to run the evaluation instead of replacing the model.
  if (!assertion) return 'CAPABILITY_UNVERIFIED';
  if (SUPPORT_RANK[assertion.support_level] < SUPPORT_RANK[requirement.minimum_support]) return 'CAPABILITY_UNVERIFIED';
  if (!assertionIsUsable(assertion, now)) return 'REGISTRY_STALE';
  if (requirement.minimum_score !== null) {
    if (assertion.quality_score === null) return 'CAPABILITY_UNVERIFIED';
    if (assertion.quality_score < requirement.minimum_score) return 'CAPABILITY_UNVERIFIED';
  }
  if (assertion.quality_threshold !== null && assertion.quality_score !== null) {
    if (assertion.quality_score < assertion.quality_threshold) return 'CAPABILITY_UNVERIFIED';
  }
  return null;
}

/** Data policy: an unknown property is a mismatch, never a pass. */
export function dataPolicyFailure(
  revision: RevisionCandidate,
  constraints: SelectionConstraints,
): SelectionFailure | null {
  // The profile may restrict which data classes it is willing to handle at all.
  if (constraints.allowed_data_classes && !constraints.allowed_data_classes.includes(constraints.data_class)) {
    return 'DATA_POLICY_MISMATCH';
  }
  if (revision.provider_kind === 'EXTERNAL') {
    // A private request never leaves the machine, whatever the entitlement says.
    if (constraints.data_class === 'PRIVATE_LOCAL_ONLY') return 'DATA_POLICY_MISMATCH';
    if (!constraints.allows_external) return 'DATA_POLICY_MISMATCH';
    if (!revision.data_policy) return 'DATA_POLICY_MISMATCH';
  }
  for (const property of constraints.required_data_properties) {
    const value = revision.data_policy?.[property];
    if (value === undefined || value === null || value === false) return 'DATA_POLICY_MISMATCH';
  }
  return null;
}

/** Hard filters. Returns the first failure, in the order that explains most. */
export function revisionFailure(
  revision: RevisionCandidate,
  requirements: Requirement[],
  constraints: SelectionConstraints,
): SelectionFailure | null {
  if (!revision.provider_active) return 'PROVIDER_SUSPENDED';
  if (!revision.model_enabled) return 'PROVIDER_SUSPENDED';
  if (revision.revision_status !== 'VERIFIED') return 'CAPABILITY_UNVERIFIED';
  if (revision.health === 'UNAVAILABLE') return 'PROVIDER_SUSPENDED';

  const policy = dataPolicyFailure(revision, constraints);
  if (policy) return policy;

  for (const requirement of requirements) {
    const failure = requirementFailure(revision, requirement, constraints.now);
    if (failure) return failure;
  }

  if (constraints.estimated_input_tokens !== undefined) {
    const window = revision.context_window ?? 0;
    if (window < constraints.estimated_input_tokens) return 'CONTEXT_TOO_SMALL';
  }
  return null;
}

/**
 * Ranking, in the order the spec allows: quality first, then verified cost,
 * then a stable tie-break. Latency and reliability are neutral until the health
 * and latency data actually exist — inventing weights for them would be worse
 * than leaving them out.
 */
export function scoreRevision(revision: RevisionCandidate, requirements: Requirement[]): number {
  const scores = requirements
    .map((requirement) => revision.assertions.find((entry) => entry.capability_key === requirement.capability_key)?.quality_score)
    .filter((value): value is number => typeof value === 'number');
  const quality = scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : 0;
  return Number(quality.toFixed(6));
}

/** Verified cost of a revision; null means unknown, which sorts last. */
export function revisionCost(revision: RevisionCandidate): number | null {
  if (revision.cost_input_per_1k === null && revision.cost_output_per_1k === null) return null;
  return (revision.cost_input_per_1k ?? 0) + (revision.cost_output_per_1k ?? 0);
}

/**
 * Ranking order, as the spec allows it: quality first, then cost, then local
 * before external at equal quality and cost, then a stable id tie-break.
 *
 * Cost is deliberately *not* folded into a single score: a cheaper model must
 * never outrank a better one, and an unknown cost must never look free.
 */
export function compareRevisions(a: RevisionCandidate, b: RevisionCandidate, requirements: Requirement[]): number {
  const quality = scoreRevision(b, requirements) - scoreRevision(a, requirements);
  if (quality !== 0) return quality;

  const costA = revisionCost(a);
  const costB = revisionCost(b);
  if (costA !== costB) {
    if (costA === null) return 1;
    if (costB === null) return -1;
    return costA - costB;
  }

  if (a.provider_kind !== b.provider_kind) return a.provider_kind === 'LOCAL' ? -1 : 1;
  return a.revision_id < b.revision_id ? -1 : a.revision_id > b.revision_id ? 1 : 0;
}

export function selectRevision(
  candidates: RevisionCandidate[],
  requirements: Requirement[],
  constraints: SelectionConstraints,
): SelectionOutcome {
  const rejected: Array<{ revision_id: string; reason: SelectionFailure }> = [];
  const eligible: Array<{ revision: RevisionCandidate; score: number }> = [];

  for (const revision of candidates) {
    const failure = revisionFailure(revision, requirements, constraints);
    if (failure) rejected.push({ revision_id: revision.revision_id, reason: failure });
    else eligible.push({ revision, score: scoreRevision(revision, requirements) });
  }

  if (!eligible.length) {
    const priority: SelectionFailure[] = [
      'DATA_POLICY_MISMATCH',
      'REGISTRY_STALE',
      'CAPABILITY_UNVERIFIED',
      'PROVIDER_SUSPENDED',
      'CONTEXT_TOO_SMALL',
    ];
    const reason = priority.find((entry) => rejected.some((item) => item.reason === entry)) ?? 'NO_ELIGIBLE_MODEL';
    return { ok: false, reason, rejected };
  }

  eligible.sort((a, b) => compareRevisions(a.revision, b.revision, requirements));

  return { ok: true, chosen: eligible[0].revision, score: eligible[0].score, rejected };
}

/** PS1 capability → the profile that expresses the same need. */
export const PROFILE_FOR_CAPABILITY: Record<AiCapability, string> = {
  SUMMARY: 'note_summarization',
  SUGGESTED_LABELS: 'quick_capture_parse',
  SUGGESTED_ACTIONS: 'quick_capture_parse',
  SEMANTIC_INDEX: 'semantic_indexing',
  PLANNING: 'note_summarization',
  TOOL_CALLING: 'quick_capture_parse',
  VISION: 'note_summarization',
  EMBEDDING: 'semantic_indexing',
  BACKGROUND_EXECUTION: 'note_summarization',
};
