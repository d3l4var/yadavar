/**
 * AX-1 — Plan Contract (ADR-A01 §4.2)
 *
 * Pure Zod schemas and types for agent plans. No I/O, no NestJS, no Prisma —
 * exported for the builder, the service, the controller and the tests so
 * every layer validates against the same definition.
 *
 * The contract is deliberately narrower than the LLM might produce:
 *   * max 5 steps (ADR-A01 §6.1, enforced in SQL too)
 *   * tool must be a dotted name (matches ToolRegistry's regex)
 *   * kind is 'read' | 'write' (matches ToolKind in tool-contract.ts)
 *   * input_shape is an object, not a string — the builder sends the shape,
 *     never the values, to the provider (ADR-A01 §5.2)
 */
import { z } from 'zod';

// --- Plan step ---------------------------------------------------------------

export const PlanStepSchema = z.object({
  /** Dotted tool name, e.g. 'tasks.list', 'calendar.entries'. */
  tool: z
    .string()
    .min(3)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'tool must be dotted lowercase'),
  /** Parameter shape only — {title:'string', duration:'number'}, never values. */
  input_shape: z.record(z.string(), z.string()),
  /**
   * Concrete values the user's own sentence supplied (e.g. {title:'خرید'}) —
   * what the executor actually passes to the tool. Optional: a step whose
   * values the server cannot know runs with `{}` and fails validation rather
   * than inventing input. `input_shape` stays the type-only description sent
   * to the provider; `input` is stored in the user's own plan row.
   */
  input: z.record(z.string(), z.unknown()).optional(),
  /** One-sentence Persian/English explanation for the user's approval card. */
  why: z.string().min(2).max(300),
  kind: z.enum(['read', 'write']),
  /** True if this step needs user data to execute (privacy label for UI). */
  needs_data: z.boolean().default(true),
});

export type PlanStep = z.infer<typeof PlanStepSchema>;

// --- Plan body (stored as JSONB) --------------------------------------------

export const PlanBodySchema = z.object({
  steps: z.array(PlanStepSchema).min(1).max(5),
});

export type PlanBody = z.infer<typeof PlanBodySchema>;

// --- LLM response (what the provider returns) --------------------------------

/**
 * The LLM is asked to return JSON: { steps: [...] }.
 * This schema validates that response before it touches the database.
 * If validation fails, the caller falls back to the template (ADR-A01 §2.3).
 */
export const LlmPlanResponseSchema = z.object({
  steps: z.array(PlanStepSchema).min(1).max(5),
});

export type LlmPlanResponse = z.infer<typeof LlmPlanResponseSchema>;

// --- Request / response DTOs (HTTP boundary) --------------------------------

export const CreatePlanRequestSchema = z.object({
  /** The user's free-form question, 2..500 chars. */
  message: z.string().trim().min(2).max(500),
  /** UUID from the client; server generates one if absent (ADR-A01 §3.2). */
  conversation_id: z.string().uuid().optional(),
  locale: z.enum(['fa', 'en']).optional(),
  /** AX-4 — the previous turn's entity hint (pronoun resolution). The
   *  server validates the shape and keeps it only as a hint inside the
   *  plan JSONB — no conversation text is ever stored (ADR-A01 §3.2). */
  context: z
    .object({
      last_entity: z.unknown().optional(),
    })
    .optional(),
});

export type CreatePlanRequest = z.infer<typeof CreatePlanRequestSchema>;

export const ListPlansQuerySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SCHEDULED', 'EXECUTING', 'PARTIAL', 'COMPLETED', 'FAILED', 'EXPIRED', 'UNDONE']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type ListPlansQuery = z.infer<typeof ListPlansQuerySchema>;

// --- Plan row (what the service returns) -------------------------------------

export interface PlanRow {
  id: string;
  conversation_id: string;
  intent: string;
  status: string;
  plan: PlanBody;
  expires_at: string;
  /** A5.4 — when a SCHEDULED plan is due; null for every other plan. */
  scheduled_for: string | null;
  model: string | null;
  tokens_used: number | null;
  created_at: string;
}

// --- Helpers (pure) ----------------------------------------------------------

/**
 * SHA-256 digest of the user message, hex, 64 chars.
 * Stored in agent_plans.message_digest — dedup, not reconstruction (ADR-A01 §3.3).
 */
export function messageDigest(message: string): string {
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  return createHash('sha256').update(message, 'utf8').digest('hex');
}

/**
 * Whether a plan is still approvable: PENDING and not past its expiry.
 */
export function isApprovable(status: string, expiresAt: Date, now: Date): boolean {
  return status === 'PENDING' && expiresAt.getTime() > now.getTime();
}

/**
 * The TTL for a PENDING plan: 30 minutes (ADR-A01 §3.2).
 */
export const PLAN_TTL_MINUTES = 30;

/**
 * The timeout for plan generation: 20 seconds (ADR-A01 §6.1, AX-1 gate G7).
 * The global request cap is 10s (main.ts), so the LLM client uses its own
 * 8.5s budget. This constant is the *documented* ceiling, not the enforced one.
 */
export const PLAN_GENERATION_TIMEOUT_MS = 20_000;

/**
 * Max steps per plan (ADR-A01 §6.1, enforced in SQL CHECK constraint too).
 */
export const MAX_STEPS_PER_PLAN = 5;
