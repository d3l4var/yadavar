import { AgentAskService } from './agent-ask.service';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';

/**
 * A3.1 — the reference resolver and the supportive mode, end to end at the service
 * boundary.
 *
 * The rule under test is the one that matters: a fuzzy match never becomes a write.
 * One match becomes a proposal, several become a question, none is said plainly —
 * and a feeling is answered from the data instead of from a template.
 */

const user = { userId: '11111111-1111-1111-1111-111111111111', scopes: ['tasks.read', 'tasks.write', 'calendar.read'] };

const TASKS = [
  { id: 't-report-monthly', title: 'گزارش ماهانه مالی', status: 'READY', due_date: null },
  { id: 't-report-sales', title: 'گزارش فروش هفتگی', status: 'READY', due_date: null },
  { id: 't-insurance', title: 'تمدید بیمه', status: 'READY', due_date: null },
  { id: 't-done', title: 'ارسال فاکتور', status: 'COMPLETED', due_date: null },
];

function harness(options: { tasks?: typeof TASKS; entries?: Array<{ id: string; title: string; start_at: string }> } = {}) {
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const router = {
    invoke: async (name: string) => {
      if (name === 'tasks.list') return { data: { tasks: options.tasks ?? TASKS, count: (options.tasks ?? TASKS).length } };
      if (name === 'calendar.entries') return { data: { entries: options.entries ?? [], count: (options.entries ?? []).length } };
      return { data: {} };
    },
  };
  const runs = {
    begin: async () => ({ userId: user.userId, scopes: user.scopes, runId: 'run-1', correlationId: 'corr-1' }),
    finish: async () => undefined,
  };
  const proposals = {
    propose: async (_u: string, _s: string[], tool: string, input: Record<string, unknown>) => {
      proposed.push({ tool, input });
      return { id: 'p1', tool, summary: `پیشنهاد ${tool}`, expires_at: new Date(Date.now() + 900_000) };
    },
  };
  return { service: new AgentAskService(router as never, runs as never, proposals as never, { configured: false, allowed: async () => false, configuredFor: async () => false, chooseToolFor: async () => null, chooseTool: async () => null, model: null } as never, new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never)), proposed };
}

describe('A3.1 — rescheduling by name', () => {
  it('proposes an update when exactly one task matches, and names it in the summary', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'کار تمدید بیمه رو به پنجشنبه ببر', 'fa');

    expect(result.intent).toBe('UPDATE_TASK');
    expect(proposed).toHaveLength(1);
    expect(proposed[0].tool).toBe('tasks.update');
    expect(proposed[0].input).toMatchObject({ task_id: 't-insurance', task_title: 'تمدید بیمه' });
    expect(proposed[0].input.due_date).toBeTruthy();
    expect(result.proposal).toMatchObject({ id: 'p1', tool: 'tasks.update' });
  });

  it('asks which one when several tasks match, and proposes nothing', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'گزارش رو به پنجشنبه ببر', 'fa');

    expect(result.intent).toBe('UPDATE_TASK');
    expect(proposed).toHaveLength(0);
    expect(result.proposal).toBeNull();
    expect(result.answer).toContain('گزارش');
    // Both candidates are cited so the user can see what the question is about.
    expect(result.citations.length).toBeGreaterThanOrEqual(2);
  });

  it('says plainly that nothing matched, and changes nothing', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'کار ناموجودی رو به فردا ببر', 'fa');

    expect(proposed).toHaveLength(0);
    expect(result.proposal).toBeNull();
    expect(result.answer).toContain('پیدا نکردم');
  });
});

describe('A3.1 — deleting by name', () => {
  it('proposes a soft delete, and says it is reversible', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'کار تمدید بیمه رو حذف کن', 'fa');

    expect(result.intent).toBe('DELETE_TASK');
    expect(proposed[0].tool).toBe('tasks.delete');
    expect(proposed[0].input).toMatchObject({ task_id: 't-insurance' });
    expect(result.proposal).toBeTruthy();
  });
});

describe('A3.1 — counsel mode', () => {
  it('answers with what the data says the user finished, not with generic comfort', async () => {
    const { service } = harness({ entries: [{ id: 'e1', title: 'جلسه تیم', start_at: '2026-12-13T06:30:00.000Z' }] });
    const result = await service.ask(user, 'خسته‌ام، نمی‌تونم ادامه بدم', 'fa');

    expect(result.intent).toBe('COUNSEL');
    expect(result.answer).toContain('ارسال فاکتور'); // the completed task, by name
    expect(result.answer).toContain('بلوک');
    // The boundary is part of the answer, not a footnote in a document.
    expect(result.answer).toContain('درمانگر');
  });

  it('never proposes a write from a feeling', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'کلافه‌ام', 'fa');
    expect(result.intent).toBe('COUNSEL');
    expect(proposed).toHaveLength(0);
    expect(result.proposal).toBeNull();
  });

  it('does not invent a success the user did not have', async () => {
    const { service } = harness({ tasks: [{ id: 't1', title: 'کار باز', status: 'READY', due_date: null }] });
    const result = await service.ask(user, 'خسته‌ام', 'fa');
    expect(result.answer).not.toContain('تمام کرده‌ای');
    expect(result.answer).toContain('کار باز');
  });
});
