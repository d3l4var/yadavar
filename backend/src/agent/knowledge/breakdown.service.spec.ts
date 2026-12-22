/**
 * KAP-7 — the breakdown: what the prompt carries, how lines are read, what happens
 * when nothing answers.
 */

import { describe, it, expect } from '@jest/globals';
import { BreakdownService } from './breakdown.service';
import { buildBreakdownPrompt, parseBreakdownLines } from './prompt-builder';

const SHAPE = {
  estimated_minutes: 45,
  priority: 'HIGH',
  energy: 'MEDIUM',
  status: 'READY',
  existing_subtasks: 0,
  age_days: 3,
  has_description: true,
};

const KB = [
  {
    id: 'k1',
    category: 'task_decomposition',
    title: 'قانون دو دقیقه',
    summary: 'اگر کمتر از دو دقیقه است، همین حالا انجامش بده',
    content: 'اولین قدم فیزیکی را تعریف کن: فایل را باز کن.',
    tags: ['2_minute_rule', 'micro_step'],
    language: 'fa',
    source_type: 'scientific_paper',
    source_ref: null,
    confidence: 0.8,
    is_active: true,
    match_count: 2,
  },
];

describe('buildBreakdownPrompt', () => {
  it('describes the task’s shape, never its words', () => {
    const prompt = buildBreakdownPrompt(SHAPE, KB, true);
    expect(prompt.user).toContain('45 minutes');
    expect(prompt.user).toContain('Priority: HIGH');
    expect(prompt.user).toContain('Age: 3 day(s)');
    expect(prompt.user).toContain('قانون دو دقیقه');
    expect(prompt.sources.map((source) => source.id)).toEqual(['k1']);
    // The system prompt says the model does not know the title, so it cannot ask for it.
    expect(prompt.system).toContain("You do not know the task's title");
  });

  it('says "unknown" rather than guessing a duration', () => {
    const prompt = buildBreakdownPrompt({ ...SHAPE, estimated_minutes: null, priority: null }, [], false);
    expect(prompt.user).toContain('Estimated length: unknown');
    expect(prompt.user).toContain('Priority: unset');
    expect(prompt.user).toContain('Language: English');
  });
});

describe('parseBreakdownLines', () => {
  it('reads a plain list', () => {
    expect(parseBreakdownLines('فایل را باز کن\nعنوان را بنویس\nیک پاراگراف اضافه کن')).toEqual([
      'فایل را باز کن',
      'عنوان را بنویس',
      'یک پاراگراف اضافه کن',
    ]);
  });

  it('strips numbering and bullets a model adds anyway', () => {
    expect(parseBreakdownLines('1. اول\n2) دوم\n- سوم\n• چهارم')).toEqual(['اول', 'دوم', 'سوم', 'چهارم']);
  });

  it('caps the list and drops blank or absurd lines', () => {
    const long = 'x'.repeat(200);
    const steps = parseBreakdownLines(`a\n\n${long}\nb\nc\nd\ne\nf`);
    expect(steps).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

function harness(gate: Record<string, unknown>, task: Record<string, unknown> | null = { id: 't1', status: 'READY', user_priority: 'HIGH', energy_level: null, estimated_duration_minutes: 45, description: 'x', created_at: new Date(Date.now() - 3 * 86_400_000), _count: { other_tasks: 0 } }) {
  const recorded: Array<Record<string, unknown>> = [];
  const service = new BreakdownService(
    { tasks: { findFirst: async () => task } } as never,
    { retrieve: async () => KB } as never,
    gate as never,
    { record: async (row: Record<string, unknown>) => { recorded.push(row); } } as never,
  );
  return { service, recorded };
}

describe('BreakdownService', () => {
  it('returns the steps and the sources when the model answers', async () => {
    const gate = {
      configured: true,
      allowed: async () => true,
      generateResponse: async () => ({ text: 'فایل را باز کن\nعنوان را بنویس\nیک خط اضافه کن', tokensUsed: 90, model: 'deepseek-v4-flash' }),
      configuredFor: async () => true,
      generateResponseFor: async () => gate.generateResponse(),
    };
    const { service, recorded } = harness(gate);
    const result = await service.breakdown({ userId: 'u1', taskId: 't1', persian: true });

    expect(result.engine).toBe('llm');
    expect(result.steps).toEqual(['فایل را باز کن', 'عنوان را بنویس', 'یک خط اضافه کن']);
    expect(result.sources.map((source) => source.id)).toEqual(['k1']);
    expect(recorded[0]).toMatchObject({ intent: 'BREAKDOWN', accepted: true, entryIds: ['k1'] });
  });

  it('returns no steps — and says why — when the gate is closed', async () => {
    const { service, recorded } = harness({ configured: false, allowed: async () => false, configuredFor: async () => false });
    const result = await service.breakdown({ userId: 'u1', taskId: 't1', persian: true });

    expect(result.steps).toBeNull();
    expect(result.fallback_reason).toBe('PROVIDER_NOT_CONFIGURED');
    expect(recorded[0]).toMatchObject({ accepted: false, rejectionReason: 'PROVIDER_NOT_CONFIGURED' });
  });

  it('refuses a single-line answer: one step is not a breakdown', async () => {
    const gate = {
      configured: true,
      allowed: async () => true,
      generateResponse: async () => ({ text: 'فقط یک قدم', tokensUsed: 20, model: 'deepseek-v4-flash' }),
      configuredFor: async () => true,
      generateResponseFor: async () => gate.generateResponse(),
    };
    const { service } = harness(gate);
    const result = await service.breakdown({ userId: 'u1', taskId: 't1', persian: true });
    expect(result.steps).toBeNull();
    expect(result.fallback_reason).toBe('TOO_FEW_STEPS');
  });

  it('404s a task the caller does not own', async () => {
    const { service } = harness({ configured: false, allowed: async () => false, configuredFor: async () => false }, null);
    await expect(service.breakdown({ userId: 'u1', taskId: 't2', persian: true })).rejects.toMatchObject({ status: 404 });
  });
});
