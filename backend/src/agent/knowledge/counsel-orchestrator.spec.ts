/**
 * KAP-5 — Unit tests for the counsel orchestrator.
 *
 * These tests verify the fallback logic and the local counsel template
 * without a real LLM provider. The LLM path is tested via the pure functions
 * (buildPrompt, validateResponse, parseTextResponse) in their own spec files.
 */

import { describe, it, expect } from '@jest/globals';
import { CounselOrchestrator, localCounsel, boundaryLine, withBoundary } from './counsel-orchestrator';

describe('localCounsel', () => {
  const tasks = [
    { id: '1', title: 'گزارش ماهانه', status: 'COMPLETED' },
    { id: '2', title: 'تماس با مشتری', status: 'COMPLETED' },
    { id: '3', title: 'خواندن کتاب', status: 'READY' },
    { id: '4', title: 'ایمیل به مدیر', status: 'INBOX' },
  ];
  const entries = [
    { id: 'e1', title: 'جلسه تیم', start_at: '2026-12-14T10:00:00Z' },
    { id: 'e2', title: 'ناهار', start_at: '2026-12-14T12:00:00Z' },
  ];

  it('names completed tasks in Persian', () => {
    const result = localCounsel(tasks, entries, true);
    expect(result.answer).toContain('گزارش ماهانه');
    expect(result.answer).toContain('تماس با مشتری');
  });

  it('names completed tasks in English', () => {
    const result = localCounsel(tasks, entries, false);
    expect(result.answer).toContain('گزارش ماهانه');
    expect(result.answer).toContain('تماس با مشتری');
  });

  it('counts today blocks', () => {
    const result = localCounsel(tasks, entries, true);
    // The template uses JavaScript number rendering (Latin digits), not
    // Persian digits — consistent with the product rule that numbers stay Latin.
    expect(result.answer).toContain('2 بلوک');
  });

  it('suggests the first open task', () => {
    const result = localCounsel(tasks, entries, true);
    expect(result.answer).toContain('خواندن کتاب');
  });

  it('includes the non-therapist disclaimer in Persian', () => {
    const result = localCounsel(tasks, entries, true);
    expect(result.answer).toContain('برنامه‌ریزم');
    expect(result.answer).toContain('درمانگر');
  });

  it('includes the non-therapist disclaimer in English', () => {
    const result = localCounsel(tasks, entries, false);
    expect(result.answer).toContain('planner');
    expect(result.answer).toContain('therapist');
  });

  it('cites completed tasks', () => {
    const result = localCounsel(tasks, entries, true);
    expect(result.citations).toContainEqual({ type: 'task', id: '1', title: 'گزارش ماهانه' });
    expect(result.citations).toContainEqual({ type: 'task', id: '2', title: 'تماس با مشتری' });
  });

  it('cites the first open task', () => {
    const result = localCounsel(tasks, entries, true);
    expect(result.citations).toContainEqual({ type: 'task', id: '3', title: 'خواندن کتاب' });
  });

  it('handles no completed tasks', () => {
    const openOnly = tasks.filter((t) => t.status !== 'COMPLETED');
    const result = localCounsel(openOnly, entries, true);
    expect(result.answer).not.toContain('تمام کرده‌ای');
    expect(result.answer).toContain('بلوک');
  });

  it('handles no open tasks', () => {
    const doneOnly = tasks.filter((t) => t.status === 'COMPLETED');
    const result = localCounsel(doneOnly, entries, true);
    expect(result.answer).toContain('کار بازی نداری');
  });

  it('handles no entries', () => {
    const result = localCounsel(tasks, [], true);
    expect(result.answer).not.toContain('بلوک');
  });

  it('handles empty everything', () => {
    const result = localCounsel([], [], true);
    expect(result.answer).toContain('کار بازی نداری');
    expect(result.citations).toEqual([]);
  });

  it('limits completed tasks to 3', () => {
    const manyDone = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      title: `Task ${i}`,
      status: 'COMPLETED',
    }));
    const result = localCounsel(manyDone, [], true);
    const completedMention = result.answer.match(/«Task \d+»/g);
    expect(completedMention).toHaveLength(3);
  });

  it('handles CANCELLED tasks as neither done nor open', () => {
    const withCancelled = [
      ...tasks,
      { id: '5', title: 'لغو شده', status: 'CANCELLED' },
    ];
    const result = localCounsel(withCancelled, entries, true);
    expect(result.answer).not.toContain('لغو شده');
  });
});

describe('withBoundary', () => {
  it('appends the boundary to a model answer that omits it', () => {
    const answer = withBoundary('خستگی الان واقعیه؛ فقط یک کار کوچک بردار.', true);
    expect(answer).toContain('خستگی الان واقعیه');
    expect(answer).toContain('درمانگر');
  });

  it('does not repeat the boundary when the model already stated it', () => {
    const answer = withBoundary(`من برنامه‌ریزم، نه درمانگر. ${boundaryLine(true)}`, true);
    expect(answer.match(/درمانگر/g)).toHaveLength(2); // once per sentence, not doubled
    expect(answer).not.toContain(`${boundaryLine(true)}\n\n${boundaryLine(true)}`);
  });

  it('uses the English boundary for an English answer', () => {
    const answer = withBoundary('That sounds heavy.', false);
    expect(answer).toContain('therapist');
    expect(answer).not.toContain('درمانگر');
  });
});

/**
 * KAP-6 — every turn leaves one row in the usage log, and the row says which path
 * answered. A log that only records successes cannot tell "nothing happened" from
 * "the provider timed out", which is the whole point of keeping it.
 */
describe('CounselOrchestrator — usage log', () => {
  const tasks = [{ id: 't1', title: 'گزارش', status: 'READY' }];
  const entries = [{ id: 'e1', title: 'جلسه', start_at: '2026-12-14T10:00:00Z' }];

  function harness(gate: Record<string, unknown>, kb: Array<Record<string, unknown>> = []) {
    const recorded: Array<Record<string, unknown>> = [];
    const orchestrator = new CounselOrchestrator(
      { retrieve: async () => kb } as never,
      gate as never,
      { record: async (row: Record<string, unknown>) => { recorded.push(row); } } as never,
    );
    return { orchestrator, recorded };
  }

  it('logs a template answer as not accepted, with the reason, and no entry ids', async () => {
    const { orchestrator, recorded } = harness({ configured: false, allowed: async () => false, configuredFor: async () => false });
    const result = await orchestrator.counsel({
      userId: 'u1',
      runId: 'r1',
      emotion: 'خسته‌ام',
      question: 'خسته‌ام',
      tasks,
      entries,
      persian: true,
    });

    expect(result.engine).toBe('template');
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      userId: 'u1',
      runId: 'r1',
      entryIds: [],
      intent: 'COUNSEL',
      accepted: false,
      rejectionReason: 'PROVIDER_NOT_CONFIGURED',
      provider: null,
    });
  });

  it('logs an accepted answer with the entries that reached the prompt', async () => {
    const kb = [
      {
        id: 'k1',
        category: 'counsel_pattern',
        title: 'خستگی',
        summary: 'استراحت بخشی از کار است',
        content: 'یک کار کوچک بردار.',
        tags: ['rest'],
        language: 'fa',
        source_type: 'product_research',
        source_ref: null,
        confidence: 0.8,
        is_active: true,
        match_count: 1,
      },
    ];
    const gate = {
      configured: true,
      allowed: async () => true,
      generateResponse: async () => ({ text: 'خستگی واقعی است؛ یک کار کوچک بردار.', tokensUsed: 120, model: 'deepseek-v4-flash' }),
      configuredFor: async () => true,
      generateResponseFor: async () => gate.generateResponse(),
    };
    const { orchestrator, recorded } = harness(gate, kb);
    const result = await orchestrator.counsel({
      userId: 'u1',
      emotion: 'خسته‌ام',
      question: 'خسته‌ام، نمی‌تونم ادامه بدم',
      tasks,
      entries,
      persian: true,
    });

    expect(result.engine).toBe('llm');
    expect(result.sources.map((source) => source.id)).toEqual(['k1']);
    expect(recorded[0]).toMatchObject({
      entryIds: ['k1'],
      accepted: true,
      provider: 'deepseek-v4-flash',
      tokensUsed: 120,
      rejectionReason: null,
    });
  });
});
