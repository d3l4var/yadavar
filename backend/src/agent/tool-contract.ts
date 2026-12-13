import { createHash } from 'node:crypto';
import type { z } from 'zod';

/**
 * The Tool Contract — A0, AI Agent Architecture §4.
 *
 * A tool is a *named, versioned, schema-checked* way to call one domain service.
 * The agent never touches Prisma and never re-implements domain logic: it asks the
 * registry for a tool, the router validates the input, and the tool calls the same
 * service the API calls.
 *
 * Three properties are structural, not conventions:
 *
 *  * **`kind` is part of the contract.** A1 may only use `read` tools; the router
 *    refuses `write` tools until A2 introduces the confirmation flow. Making the
 *    kind a field means "no writes in A1" is enforced by code, not by review.
 *  * **Scopes are declared per tool**, and the router checks them against the
 *    caller's scopes — the same scope vocabulary OAuth uses, so an agent acting for
 *    a user cannot exceed what that user granted.
 *  * **Input and output are both validated.** A tool that returns a shape the
 *    contract did not promise is a bug the router catches at the boundary instead
 *    of letting it reach a prompt.
 */

export type ToolKind = 'read' | 'write';

export interface ToolContext {
  /** Whose data this is. Always from the authenticated caller, never from input. */
  userId: string;
  /** Scopes the caller holds (OAuth token scopes, or all scopes for a session). */
  scopes: string[];
  /** Groups every call made for one agent turn. */
  runId: string;
  /** Ties a run to the request that started it, for logs and audit. */
  correlationId: string;
}

/**
 * A write tool may only run with an approved proposal behind it. The type is the
 * enforcement: `invoke` refuses a write tool without one, and the proposals service
 * is the only caller that has a real id to pass.
 */
export interface WriteAuthorization {
  proposal_id: string;
}

export interface ToolDefinition<TIn extends z.ZodTypeAny = z.ZodTypeAny, TOut extends z.ZodTypeAny = z.ZodTypeAny> {
  /** Dotted, module-prefixed: `tasks.list`, `notes.search`. */
  name: string;
  /** Bumped when the shape changes. Old versions stay registered until retired. */
  version: number;
  kind: ToolKind;
  /** One sentence a model can read to decide whether the tool is relevant. */
  description: string;
  scopes: string[];
  input: TIn;
  output: TOut;
  handler: (input: z.infer<TIn>, ctx: ToolContext) => Promise<z.infer<TOut>>;
}

export type ToolErrorCode =
  | 'UNKNOWN_TOOL'
  | 'TOOL_VERSION_MISMATCH'
  | 'INVALID_INPUT'
  | 'INVALID_OUTPUT'
  | 'SCOPE_DENIED'
  | 'WRITE_NOT_ALLOWED'
  | 'WRITE_REQUIRES_CONFIRMATION'
  | 'TOOL_FAILED';

export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** What the router returns to its caller: the data, plus what it cost. */
export interface ToolInvocation<T = unknown> {
  tool: string;
  version: number;
  kind: ToolKind;
  data: T;
  duration_ms: number;
  run_id: string;
  call_id: string;
}

/** A short, stable fingerprint of a payload — for the ledger, never the payload. */
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 32);
}