/**
 * KAP-6 — the explanation: what goes to the model, and what happens when nothing does.
 *
 * The privacy rule is the one worth pinning: the prompt carries reason codes, component
 * values and a capacity number. It must never carry the task's title, its notes or its id.
 */

import { describe, it, expect } from '@jest/globals';
import { ExplainService } from './explain.service';
import { buildExplainPrompt } from './prompt-builder';

const KB = [
  {
    id: 'k1',
    category: 'planning_method',
    title: 'Time blocking',
    summary: 'بلوک‌های کوچک‌تر از ۲۵ دقیقه',
    content: 'کار را به بلوک‌های کوچک بشکن.',
    tags: ['time_blocking'],
    language: 'fa',
    source_type: 'scientific_paper',
    source_ref: null,
    confidence: 0.8,
    is_active: true,
    match_count: 1,
  },
];

const SCORED = {
  task_id: 't1',
  rank: 1,
  score: 0.82,
  confidence: 0.7,
  components: {
    p: { value: 1, weight: 0.3, state: 'known', raw: {} },
    d: { value: 0.8, weight: 0.25, state: 'known', raw: {} },
    c: { value: 0.4, weight: 0.1, state: 'known', raw: {} },
  },
  reasons: ['high_priority', 'due_soon'],
  flags: [],
};

function harness(gate: Record<string, unknown>) {
  const recorded: Array<Record<string, unknown>> = [];
  const service = new ExplainService(
    { rank: async () => ({ ranked: { ready: [SCORED], blocked: [], excluded: 0 }, meta: { capacity: { time_minutes: 120, source: 'WORKING_HOURS' } } }) } as never,
    { retrieve: async () => KB } as never,
    gate as never,
    { record: async (row: Record<string, unknown>) => { recorded.push(row); } } as never,
  );
  return { service, recorded };
}

describe('buildExplainPrompt', () => {
  it('sends codes and numbers, never the task itself', () => {
    const prompt = buildExplainPrompt(
      {
        reasons: ['high_priority', 'due_soon'],
        components: [{ key: 'p', state: 'known', value: 1 }],
        capacity: { time_minutes: 120, source: 'WORKING_HOURS' },
        rank: 1,
        knowledge: KB,
      },
      true,
    );

    expect(prompt.user).toContain('high_priority');
    expect(prompt.user).toContain('120 minutes');
    expect(prompt.user).toContain('Language: Persian');
    // The knowledge is included; the task is not.
    expect(prompt.user).toContain('Time blocking');
    expect(prompt.sources.map((source) => source.id)).toEqual(['k1']);
  });

  it('says "none" rather than inventing reasons when the engine gave none', () => {
    const prompt = buildExplainPrompt(
      { reasons: [], components: [], capacity: { time_minutes: null, source: null }, rank: 3, knowledge: [] },
      false,
    );
    expect(prompt.user).toContain('Reasons: none');
    expect(prompt.user).toContain('Free capacity today: unknown');
    expect(prompt.user).toContain('Language: English');
  });
});

describe('ExplainService', () => {
  it('returns the prose and the sources when the provider answers', async () => {
    const gate = {
      configured: true,
      allowed: async () => true,
      generateResponse: async () => ({ text: 'این کار اول است چون مهلتش نزدیک است.', tokensUsed: 140, model: 'deepseek-v4-flash' }),
      configuredFor: async () => true,
      generateResponseFor: async () => gate.generateResponse(),
    };
    const { service, recorded } = harness(gate);
    const result = await service.explain({ userId: 'u1', taskId: 't1', persian: true });

    expect(result.engine).toBe('llm');
    expect(result.answer).toContain('مهلتش نزدیک');
    expect(result.sources.map((source) => source.id)).toEqual(['k1']);
    expect(result.reasons).toEqual(['high_priority', 'due_soon']);
    expect(recorded[0]).toMatchObject({ intent: 'PLAN', accepted: true, entryIds: ['k1'], provider: 'deepseek-v4-flash' });
  });

  it('returns no prose — and says why — when the gate is closed', async () => {
    const { service, recorded } = harness({ configured: false, allowed: async () => false, configuredFor: async () => false });
    const result = await service.explain({ userId: 'u1', taskId: 't1', persian: true });

    expect(result.answer).toBeNull();
    expect(result.engine).toBe('template');
    expect(result.fallback_reason).toBe('PROVIDER_NOT_CONFIGURED');
    // The engine's own answer still comes back, so the card keeps its reason chips.
    expect(result.reasons).toEqual(['high_priority', 'due_soon']);
    expect(recorded[0]).toMatchObject({ accepted: false, rejectionReason: 'PROVIDER_NOT_CONFIGURED' });
  });

  it('refuses a task that is not among the caller’s ready work, without confirming it exists', async () => {
    const { service } = harness({ configured: false, allowed: async () => false, configuredFor: async () => false });
    await expect(service.explain({ userId: 'u1', taskId: 'someone-elses', persian: true })).rejects.toMatchObject({
      status: 404,
    });
  });
});
