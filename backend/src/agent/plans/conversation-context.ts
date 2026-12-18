/**
 * AX-4 — Conversation Context (ADR-A01 §3.2, §5.1)
 *
 * Pure functions for conversation lifecycle:
 *   * consent check for agent.converse (separated from ai.enabled)
 *   * conversation_id generation
 *   * max plans per conversation (5)
 *   * retention: PENDING → EXPIRED after 30 min, COMPLETED → hard delete after
 *     7 days, UNDONE → hard delete immediately
 *
 * The service calls these and performs the I/O. This keeps the retention
 * logic testable without a database.
 */

/** Max plans per conversation (ADR-A01 §3.2). */
export const MAX_PLANS_PER_CONVERSATION = 5;

/** Retention for PENDING plans: 30 minutes (ADR-A01 §3.2). */
export const PENDING_TTL_MINUTES = 30;

/** Retention for COMPLETED plans: 7 days before hard delete (ADR-A01 §3.2). */
export const COMPLETED_RETENTION_DAYS = 7;

/** The consent key in users.preferences — separate from ai.enabled. */
export const AGENT_CONVERSE_CONSENT_KEY = 'agent_converse_enabled';

/**
 * Extract the agent.converse consent from the user's preferences.
 *
 * The consent is stored in `users.preferences.agent_converse_enabled` (boolean).
 * It defaults to false — the user must explicitly enable the agentic plan
 * feature, separate from the existing `ai.enabled` consent (ADR-A01 §5.1).
 */
export function hasAgentConverseConsent(preferences: unknown): boolean {
  if (!preferences || typeof preferences !== 'object') return false;
  const prefs = preferences as Record<string, unknown>;
  return prefs[AGENT_CONVERSE_CONSENT_KEY] === true;
}

/**
 * Whether a conversation has reached the plan limit.
 * The count is the number of plans (any status) with the same conversation_id.
 */
export function isConversationFull(planCount: number): boolean {
  return planCount >= MAX_PLANS_PER_CONVERSATION;
}

/**
 * Whether a PENDING plan has expired and should be auto-expired.
 *
 * A PENDING plan is expired if `expires_at` is in the past relative to `now`.
 * The SQL CHECK and the atomic claim in the service already enforce this,
 * but this function lets the retention sweeper identify expired rows.
 */
export function isPendingExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

/**
 * Whether a COMPLETED/FAILED plan should be hard-deleted (retention window passed).
 *
 * A completed plan is hard-deleted 7 days after `completed_at`.
 */
export function isCompletedExpired(completedAt: Date, now: Date): boolean {
  const ageMs = now.getTime() - completedAt.getTime();
  return ageMs >= COMPLETED_RETENTION_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * The retention action for a plan, based on its status and timestamps.
 *
 *   PENDING + expired   → EXPIRE  (set status to EXPIRED)
 *   COMPLETED + old     → DELETE  (hard delete the row)
 *   UNDONE              → DELETE  (hard delete immediately)
 *   anything else       → KEEP    (no action)
 */
export type RetentionAction = 'KEEP' | 'EXPIRE' | 'DELETE';

export function retentionAction(
  status: string,
  expiresAt: Date | null,
  completedAt: Date | null,
  now: Date,
): RetentionAction {
  if (status === 'UNDONE') return 'DELETE';

  if (status === 'PENDING' && expiresAt) {
    return isPendingExpired(expiresAt, now) ? 'EXPIRE' : 'KEEP';
  }

  if ((status === 'COMPLETED' || status === 'FAILED') && completedAt) {
    return isCompletedExpired(completedAt, now) ? 'DELETE' : 'KEEP';
  }

  return 'KEEP';
}

/**
 * Generate a new conversation_id UUID.
 * The client generates one with the same uuid() helper; if absent, the server
 * generates one here (ADR-A01 §3.2).
 */
export function newConversationId(): string {
  const { randomUUID } = require('node:crypto') as typeof import('node:crypto');
  return randomUUID();
}

/**
 * last_entity — the previous turn's entity, kept on the server so a pronoun
 * ("این رو تبدیل کن") resolves. The server stores no conversation text —
 * only this hint, and it dies with the conversation (ADR-A01 §3.2, §5.2).
 *
 * The last_entity is passed by the client in the request body. The server
 * validates it and stores it as a hint in the plan's JSONB (not a separate
 * column, so no migration is needed).
 */
export interface LastEntity {
  type: 'task' | 'note' | 'event';
  id: string;
  title?: string;
}

export function isValidLastEntity(value: unknown): value is LastEntity {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.type === 'task' || v.type === 'note' || v.type === 'event'
  ) && typeof v.id === 'string' && v.id.length > 0;
}
