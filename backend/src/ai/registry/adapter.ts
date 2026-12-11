/**
 * PS1 — the adapter boundary.
 *
 * P2.6 defined `AiProvider` as a synchronous, local-only function. That was the
 * right shape for one extractive provider and the wrong shape for anything that
 * has a deadline, a token budget, a cost or a network. `ModelAdapter` is the
 * generalisation: async, capability-declaring, usage-reporting, and honest about
 * whether it leaves the machine.
 *
 * The contract below is not documentation — `adapter.contract.spec.ts` runs every
 * adapter against it. A new provider is "done" when it passes that suite, not
 * when it returns a plausible string.
 *
 * Contract (enforced by the suite):
 *   C1  `capabilities` is truthful: invoking an undeclared capability throws
 *       ModelAdapterError('CAPABILITY_UNSUPPORTED'), never a guess.
 *   C2  `makesNetworkCalls === false` ⇒ no fetch/socket/http is attempted.
 *       The suite poisons `fetch` and fails on any call.
 *   C3  Deterministic for the same input when `deterministic === true`.
 *   C4  `usage.tokens_in`/`tokens_out` are non-negative integers and
 *       `cost_usd >= 0`; a local adapter reports cost 0.
 *   C5  `confidence` is within [0, 1].
 *   C6  An input larger than the model's window throws INPUT_TOO_LARGE before
 *       any work happens.
 *   C7  A missed deadline throws TIMEOUT (or completes) — never hangs.
 *   C8  Failures are `ModelAdapterError` with a stable `code`, never a bare
 *       Error and never a rejected string.
 */

import type { AiCapability } from './resolver';

export interface ModelInvocationInput {
  capability: AiCapability;
  text: string;
  title?: string | null;
  locale?: string;
  max_output_tokens?: number;
}

export interface ModelUsage {
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}

export interface ModelInvocationResult {
  output: Record<string, unknown>;
  /** 0..1 */
  confidence: number;
  usage: ModelUsage;
  provider_request_id?: string | null;
}

export interface ModelInvocationOptions {
  deadline_ms: number;
  trace_id?: string;
}

export type ModelAdapterErrorCode =
  | 'CAPABILITY_UNSUPPORTED'
  | 'INPUT_TOO_LARGE'
  | 'TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'ADAPTER_NOT_FOUND';

export class ModelAdapterError extends Error {
  constructor(
    readonly code: ModelAdapterErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ModelAdapterError';
  }
}

export interface ModelAdapter {
  readonly provider_code: string;
  readonly model_code: string;
  readonly capabilities: readonly AiCapability[];
  /** False is a promise: the adapter must not open a socket. */
  readonly makesNetworkCalls: boolean;
  readonly deterministic: boolean;
  /** The model's input window, used for C6 and for the resolver's estimate. */
  readonly max_input_tokens: number;
  invoke(input: ModelInvocationInput, options: ModelInvocationOptions): Promise<ModelInvocationResult>;
}

/**
 * Deterministic token estimate. Not a tokeniser: a tokeniser per provider would
 * put provider knowledge back into the resolver. A conservative character ratio
 * is enough to refuse an obviously oversized payload and to price a call.
 */
export function estimateTokens(text: string): number {
  // Whitespace is not tokens: an empty note must cost zero, not one.
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

/** Clamp a confidence into the contract's range instead of trusting a provider. */
export function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Round a cost to the ledger's numeric(12,6) precision. */
export function roundCost(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Number(value.toFixed(6));
}
