/**
 * AX-1 — plan-contract tests
 *
 * Pure unit tests for the Zod schemas. No I/O, no mocks — each test checks
 * one property of the contract so a schema change that breaks a caller is
 * caught here, not at the controller.
 */
import { describe, it, expect } from '@jest/globals';
import {
  PlanStepSchema,
  PlanBodySchema,
  LlmPlanResponseSchema,
  CreatePlanRequestSchema,
  ListPlansQuerySchema,
  messageDigest,
  isApprovable,
  PLAN_TTL_MINUTES,
  MAX_STEPS_PER_PLAN,
} from './plan-contract';

describe('PlanStepSchema', () => {
  const valid = {
    tool: 'tasks.list',
    input_shape: { title: 'string', status: 'string' },
    why: 'برای دیدن وظیفه‌های امروز',
    kind: 'read',
    needs_data: true,
  };

  it('accepts a valid read step', () => {
    const result = PlanStepSchema.safeParse(valid);
    expect(result.success).toBe(true);
  });

  it('keeps optional concrete input values alongside the type-only shape', () => {
    const result = PlanStepSchema.safeParse({ ...valid, input: { title: 'خرید نان' } });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.input).toEqual({ title: 'خرید نان' });
  });

  it('accepts a step without input (shape only)', () => {
    const result = PlanStepSchema.safeParse(valid);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.input).toBeUndefined();
  });

  it('accepts a write step', () => {
    const result = PlanStepSchema.safeParse({ ...valid, kind: 'write' });
    expect(result.success).toBe(true);
  });

  it('rejects a non-dotted tool name', () => {
    const result = PlanStepSchema.safeParse({ ...valid, tool: 'tasks' });
    expect(result.success).toBe(false);
  });

  it('rejects an uppercase tool name', () => {
    const result = PlanStepSchema.safeParse({ ...valid, tool: 'Tasks.List' });
    expect(result.success).toBe(false);
  });

  it('rejects kind other than read/write', () => {
    const result = PlanStepSchema.safeParse({ ...valid, kind: 'delete' });
    expect(result.success).toBe(false);
  });

  it('rejects empty why', () => {
    const result = PlanStepSchema.safeParse({ ...valid, why: '' });
    expect(result.success).toBe(false);
  });

  it('defaults needs_data to true', () => {
    const step = { tool: 'tasks.list', input_shape: {}, why: 'xx', kind: 'read' as const };
    const result = PlanStepSchema.parse(step);
    expect(result.needs_data).toBe(true);
  });

  it('accepts needs_data: false (a step that only sends shapes, not data)', () => {
    const result = PlanStepSchema.safeParse({ ...valid, needs_data: false });
    expect(result.success).toBe(true);
  });
});

describe('PlanBodySchema', () => {
  const step = { tool: 'tasks.list', input_shape: {}, why: 'xx', kind: 'read' as const };

  it('accepts 1 step', () => {
    expect(PlanBodySchema.safeParse({ steps: [step] }).success).toBe(true);
  });

  it('accepts exactly 5 steps', () => {
    expect(PlanBodySchema.safeParse({ steps: Array(5).fill(step) }).success).toBe(true);
  });

  it('rejects 0 steps', () => {
    expect(PlanBodySchema.safeParse({ steps: [] }).success).toBe(false);
  });

  it('rejects 6 steps (max 5 per ADR-A01)', () => {
    expect(PlanBodySchema.safeParse({ steps: Array(6).fill(step) }).success).toBe(false);
  });

  it('rejects a step with an invalid tool', () => {
    const bad = { ...step, tool: 'invalid' };
    expect(PlanBodySchema.safeParse({ steps: [bad] }).success).toBe(false);
  });
});

describe('LlmPlanResponseSchema', () => {
  it('accepts a well-formed LLM response', () => {
    const response = {
      steps: [
        { tool: 'tasks.list', input_shape: { status: 'string' }, why: 'list tasks', kind: 'read' },
        { tool: 'calendar.create', input_shape: { title: 'string' }, why: 'create block', kind: 'write' },
      ],
    };
    expect(LlmPlanResponseSchema.safeParse(response).success).toBe(true);
  });

  it('rejects extra fields at the top level (strict)', () => {
    const response = { steps: [], extra: 'no' };
    expect(LlmPlanResponseSchema.safeParse(response).success).toBe(false);
  });

  it('rejects a string where an object is expected', () => {
    expect(LlmPlanResponseSchema.safeParse('not json').success).toBe(false);
  });
});

describe('CreatePlanRequestSchema', () => {
  it('accepts a valid request', () => {
    expect(CreatePlanRequestSchema.safeParse({ message: 'سه تا وظیفه فردا رو ببین' }).success).toBe(true);
  });

  it('accepts a conversation_id and locale', () => {
    expect(
      CreatePlanRequestSchema.safeParse({
        message: 'hello',
        conversation_id: '12345678-1234-4234-8234-123456789012',
        locale: 'en',
      }).success,
    ).toBe(true);
  });

  it('rejects a message shorter than 2 chars', () => {
    expect(CreatePlanRequestSchema.safeParse({ message: 'a' }).success).toBe(false);
  });

  it('rejects a message longer than 500 chars', () => {
    expect(CreatePlanRequestSchema.safeParse({ message: 'x'.repeat(501) }).success).toBe(false);
  });

  it('rejects an invalid UUID for conversation_id', () => {
    expect(CreatePlanRequestSchema.safeParse({ message: 'hi', conversation_id: 'not-a-uuid' }).success).toBe(false);
  });

  it('rejects an invalid locale', () => {
    expect(CreatePlanRequestSchema.safeParse({ message: 'hi', locale: 'de' }).success).toBe(false);
  });
});

describe('ListPlansQuerySchema', () => {
  it('defaults limit to 20', () => {
    const result = ListPlansQuerySchema.parse({});
    expect(result.limit).toBe(20);
  });

  it('coerces string limit to number', () => {
    const result = ListPlansQuerySchema.parse({ limit: '5' });
    expect(result.limit).toBe(5);
  });

  it('rejects limit > 50', () => {
    expect(ListPlansQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
  });

  it('accepts a valid status', () => {
    expect(ListPlansQuerySchema.safeParse({ status: 'PENDING' }).success).toBe(true);
  });

  it('rejects an invalid status', () => {
    expect(ListPlansQuerySchema.safeParse({ status: 'WAITING' }).success).toBe(false);
  });
});

describe('messageDigest', () => {
  it('returns a 64-char hex string', () => {
    const d = messageDigest('hello');
    expect(d).toHaveLength(64);
    expect(d).toMatch(/^[0-9a-f]+$/);
  });

  it('is deterministic for the same input', () => {
    expect(messageDigest('test')).toBe(messageDigest('test'));
  });

  it('differs for different inputs', () => {
    expect(messageDigest('a')).not.toBe(messageDigest('b'));
  });
});

describe('isApprovable', () => {
  it('returns true for PENDING and not expired', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isApprovable('PENDING', expires, now)).toBe(true);
  });

  it('returns false for APPROVED', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isApprovable('APPROVED', expires, now)).toBe(false);
  });

  it('returns false when expired', () => {
    const now = new Date('2026-12-15T12:31:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isApprovable('PENDING', expires, now)).toBe(false);
  });

  it('returns false at exactly the expiry time', () => {
    const now = new Date('2026-12-15T12:30:00Z');
    const expires = new Date('2026-12-15T12:30:00Z');
    expect(isApprovable('PENDING', expires, now)).toBe(false);
  });
});

describe('constants', () => {
  it('PLAN_TTL_MINUTES is 30 (ADR-A01 §3.2)', () => {
    expect(PLAN_TTL_MINUTES).toBe(30);
  });

  it('MAX_STEPS_PER_PLAN is 5 (ADR-A01 §6.1)', () => {
    expect(MAX_STEPS_PER_PLAN).toBe(5);
  });
});
