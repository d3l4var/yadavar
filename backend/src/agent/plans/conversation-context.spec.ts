/**
 * AX-4 — conversation-context tests
 *
 * Pure unit tests for retention logic, consent check, and last_entity
 * validation. No I/O, no mocks.
 */
import { describe, it, expect } from '@jest/globals';
import {
  hasAgentConverseConsent,
  isConversationFull,
  isPendingExpired,
  isCompletedExpired,
  retentionAction,
  newConversationId,
  isValidLastEntity,
  MAX_PLANS_PER_CONVERSATION,
  PENDING_TTL_MINUTES,
  COMPLETED_RETENTION_DAYS,
} from './conversation-context';

describe('hasAgentConverseConsent', () => {
  it('returns true when agent_converse_enabled is true', () => {
    expect(hasAgentConverseConsent({ agent_converse_enabled: true })).toBe(true);
  });

  it('returns false when agent_converse_enabled is false', () => {
    expect(hasAgentConverseConsent({ agent_converse_enabled: false })).toBe(false);
  });

  it('returns false when agent_converse_enabled is missing', () => {
    expect(hasAgentConverseConsent({})).toBe(false);
  });

  it('returns false when preferences is null', () => {
    expect(hasAgentConverseConsent(null)).toBe(false);
  });

  it('returns false when preferences is not an object', () => {
    expect(hasAgentConverseConsent('yes')).toBe(false);
  });

  it('returns false when agent_converse_enabled is truthy but not true', () => {
    expect(hasAgentConverseConsent({ agent_converse_enabled: 'yes' })).toBe(false);
    expect(hasAgentConverseConsent({ agent_converse_enabled: 1 })).toBe(false);
  });

  it('is independent of ai.enabled consent', () => {
    // ai.enabled is a separate key; agent.converse is its own key
    expect(hasAgentConverseConsent({ ai: { enabled: true } })).toBe(false);
    expect(hasAgentConverseConsent({ ai: { enabled: true }, agent_converse_enabled: true })).toBe(true);
  });
});

describe('isConversationFull', () => {
  it('returns false when count is 0', () => {
    expect(isConversationFull(0)).toBe(false);
  });

  it('returns false when count is below max', () => {
    expect(isConversationFull(4)).toBe(false);
  });

  it('returns true when count equals max (5)', () => {
    expect(isConversationFull(5)).toBe(true);
  });

  it('returns true when count exceeds max', () => {
    expect(isConversationFull(10)).toBe(true);
  });

  it('uses MAX_PLANS_PER_CONVERSATION which is 5', () => {
    expect(MAX_PLANS_PER_CONVERSATION).toBe(5);
  });
});

describe('isPendingExpired', () => {
  it('returns false when expires_at is in the future', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isPendingExpired(expires, now)).toBe(false);
  });

  it('returns true when expires_at is in the past', () => {
    const now = new Date('2026-12-15T12:31:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isPendingExpired(expires, now)).toBe(true);
  });

  it('returns true at the exact expiry time', () => {
    const now = new Date('2026-12-15T12:30:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isPendingExpired(expires, now)).toBe(true);
  });
});

describe('isCompletedExpired', () => {
  it('returns false when completed_at is within 7 days', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const completed = new Date('2026-12-14T12:00:00Z'); // 1 day ago
    expect(isCompletedExpired(completed, now)).toBe(false);
  });

  it('returns true when completed_at is exactly 7 days ago', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const completed = new Date('2026-12-08T12:00:00Z'); // 7 days ago
    expect(isCompletedExpired(completed, now)).toBe(true);
  });

  it('returns true when completed_at is more than 7 days ago', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const completed = new Date('2026-12-01T12:00:00Z'); // 14 days ago
    expect(isCompletedExpired(completed, now)).toBe(true);
  });
});

describe('retentionAction', () => {
  const now = new Date('2026-12-15T12:00:00Z');

  it('returns DELETE for UNDONE', () => {
    expect(retentionAction('UNDONE', null, null, now)).toBe('DELETE');
  });

  it('returns EXPIRE for PENDING that is past expires_at', () => {
    const past = new Date('2026-12-15T11:00:00Z');
    expect(retentionAction('PENDING', past, null, now)).toBe('EXPIRE');
  });

  it('returns KEEP for PENDING that is not yet expired', () => {
    const future = new Date('2026-12-15T12:30:00Z');
    expect(retentionAction('PENDING', future, null, now)).toBe('KEEP');
  });

  it('returns DELETE for COMPLETED older than 7 days', () => {
    const oldCompleted = new Date('2026-12-07T12:00:00Z');
    expect(retentionAction('COMPLETED', null, oldCompleted, now)).toBe('DELETE');
  });

  it('returns KEEP for COMPLETED within 7 days', () => {
    const recentCompleted = new Date('2026-12-14T12:00:00Z');
    expect(retentionAction('COMPLETED', null, recentCompleted, now)).toBe('KEEP');
  });

  it('returns DELETE for FAILED older than 7 days', () => {
    const oldCompleted = new Date('2026-12-07T12:00:00Z');
    expect(retentionAction('FAILED', null, oldCompleted, now)).toBe('DELETE');
  });

  it('returns KEEP for REJECTED', () => {
    expect(retentionAction('REJECTED', null, null, now)).toBe('KEEP');
  });

  it('returns KEEP for EXECUTING', () => {
    expect(retentionAction('EXECUTING', null, null, now)).toBe('KEEP');
  });

  it('returns KEEP for APPROVED', () => {
    expect(retentionAction('APPROVED', null, null, now)).toBe('KEEP');
  });

  it('returns KEEP for EXPIRED (already expired)', () => {
    expect(retentionAction('EXPIRED', null, null, now)).toBe('KEEP');
  });
});

describe('newConversationId', () => {
  it('returns a UUID string', () => {
    const id = newConversationId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('generates unique ids', () => {
    const a = newConversationId();
    const b = newConversationId();
    expect(a).not.toBe(b);
  });
});

describe('isValidLastEntity', () => {
  it('returns true for a valid task entity', () => {
    expect(isValidLastEntity({ type: 'task', id: 'uuid-1' })).toBe(true);
  });

  it('returns true for a valid note entity with title', () => {
    expect(isValidLastEntity({ type: 'note', id: 'uuid-2', title: 'my note' })).toBe(true);
  });

  it('returns true for a valid event entity', () => {
    expect(isValidLastEntity({ type: 'event', id: 'uuid-3' })).toBe(true);
  });

  it('returns false for invalid type', () => {
    expect(isValidLastEntity({ type: 'project', id: 'uuid-4' })).toBe(false);
  });

  it('returns false for missing id', () => {
    expect(isValidLastEntity({ type: 'task' })).toBe(false);
  });

  it('returns false for empty id', () => {
    expect(isValidLastEntity({ type: 'task', id: '' })).toBe(false);
  });

  it('returns false for null', () => {
    expect(isValidLastEntity(null)).toBe(false);
  });

  it('returns false for non-object', () => {
    expect(isValidLastEntity('task')).toBe(false);
  });
});

describe('constants', () => {
  it('PENDING_TTL_MINUTES is 30', () => {
    expect(PENDING_TTL_MINUTES).toBe(30);
  });

  it('COMPLETED_RETENTION_DAYS is 7', () => {
    expect(COMPLETED_RETENTION_DAYS).toBe(7);
  });
});
