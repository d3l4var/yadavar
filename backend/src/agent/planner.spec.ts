import { RuleBasedPlanner, noteQuery, proposalTitle } from './planner';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { AgentAskService, MAX_CALLS_PER_TURN } from './agent-ask.service';

/**
 * A1 — the planner and one turn.
 *
 * The planner is deterministic on purpose: an answer that is a template over real
 * data can be tested exactly, and "the model said something plausible" is not a
 * property anyone can assert. These tests pin the three question shapes A1 claims to
 * support, the honest refusal for everything else, and the rule that a turn never
 * plans more than four reads.
 */

const NOW = new Date('2026-12-13T09:00:00.000Z');
const planner = new RuleBasedPlanner();

describe('RuleBasedPlanner.plan', () => {
  it('routes "today" to the calendar and the open tasks', () => {
    const plan = planner.plan('برنامهٔ امروز من چیست؟', NOW);
    expect(plan.intent).toBe('TODAY');
    expect(plan.calls.map((call) => call.tool)).toEqual(['calendar.entries', 'tasks.list']);
    // The window is one day, and it is the caller's day — not a hardcoded range.
    // Compared in the local calendar: the planner resolves the caller's local
    // midnight, so the UTC hour of that instant depends on the machine's zone.
    const window = plan.calls[0].input as { start_date: string; end_date: string };
    const localDay = (instant: string) => {
      const d = new Date(instant);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    expect(localDay(window.start_date)).toBe(localDay(NOW.toISOString()));
    expect(new Date(window.end_date).getTime() - new Date(window.start_date).getTime()).toBeGreaterThanOrEqual(23 * 3600 * 1000);
  });

  it('routes "what first" to tasks then the calendar', () => {
    const plan = planner.plan('چه کاری را اول انجام بدهم؟', NOW);
    expect(plan.intent).toBe('NEXT');
    expect(plan.calls.map((call) => call.tool)).toEqual(['tasks.list', 'calendar.entries']);
  });

  it('turns a note question into a search query without the question words', () => {
    const plan = planner.plan('یادداشت درباره پروژه قنات را پیدا کن', NOW);
    expect(plan.intent).toBe('SEARCH_NOTES');
    expect(plan.calls[0].tool).toBe('notes.search');
    expect(plan.calls[0].input.query).toBe('پروژه قنات');
  });

  it('refuses a note search that has no query instead of searching for nothing', () => {
    const plan = planner.plan('یادداشت', NOW);
    expect(plan.intent).toBe('SEARCH_NOTES');
    expect(plan.calls).toHaveLength(0);
    expect(plan.refusal).toBeTruthy();
  });

  it('turns a "remind me to" request into a proposal, never a write', () => {
    const plan = planner.plan('یادم باشه فردا گزارش بنویسم', NOW);
    expect(plan.intent).toBe('PROPOSE_TASK');
    // No tool call: the planner has no path to a handler.
    expect(plan.calls).toHaveLength(0);
    expect(plan.proposal).toEqual({ tool: 'tasks.create', input: { title: 'فردا گزارش بنویسم' }, reason: expect.any(String) });
  });

  it('refuses a proposal request that carries no title', () => {
    const plan = planner.plan('یک کار جدید اضافه کن', NOW);
    expect(plan.intent).toBe('PROPOSE_TASK');
    expect(plan.proposal).toBeUndefined();
    expect(plan.refusal).toBeTruthy();
  });

  it('strips the request words from a proposed title', () => {
    expect(proposalTitle('add a task call the dentist')).toBe('call the dentist');
    expect(proposalTitle('یادم باشه زنگ بزنم')).toBe('زنگ بزنم');
  });

  it('refuses a question it does not understand rather than guessing', () => {
    const plan = planner.plan('قیمت دلار چقدر است؟', NOW);
    expect(plan.intent).toBe('UNSUPPORTED');
    expect(plan.calls).toHaveLength(0);
    expect(plan.refusal).toMatch(/امروز/);
  });

  it('strips punctuation and question words from a query, and caps it', () => {
    expect(noteQuery('note about the budget?')).toBe('the budget');
    // `\b` does not work on Persian text, which is why the stripper is token-based.
    expect(noteQuery('یادداشت درباره پروژه')).toBe('پروژه');
    expect(noteQuery('یادداشت؟')).toBe('');
    expect(noteQuery('x'.repeat(400)).length).toBeLessThanOrEqual(200);
  });
});

describe('RuleBasedPlanner.answer', () => {
  const plan = planner.plan('برنامهٔ امروز', NOW);

  it('reports both the calendar and the tasks, and cites what it names', () => {
    const answer = planner.answer({
      question: 'برنامهٔ امروز',
      plan,
      now: NOW,
      results: [
        {
          tool: 'calendar.entries',
          data: {
            entries: [
              { id: 'e1', title: 'جلسه تیم', start_at: '2026-12-13T06:30:00.000Z', end_at: '2026-12-13T07:30:00.000Z' },
            ],
          },
        },
        { tool: 'tasks.list', data: { tasks: [{ id: 't1', title: 'گزارش', status: 'READY', due_date: null }] } },
      ],
    });

    expect(answer.answer).toContain('جلسه تیم');
    expect(answer.answer).toContain('گزارش');
    expect(answer.citations).toEqual(
      expect.arrayContaining([
        { type: 'event', id: 'e1', title: 'جلسه تیم' },
        { type: 'task', id: 't1', title: 'گزارش' },
      ]),
    );
    expect(answer.deterministic).toBe(true);
  });

  it('says a day is empty instead of inventing content for it', () => {
    const answer = planner.answer({
      question: 'برنامهٔ امروز',
      plan,
      now: NOW,
      results: [
        { tool: 'calendar.entries', data: { entries: [] } },
        { tool: 'tasks.list', data: { tasks: [] } },
      ],
    });
    expect(answer.answer).toContain('بلوکی در تقویم نیست');
    expect(answer.answer).toContain('کار بازی نداری');
    expect(answer.citations).toHaveLength(0);
  });

  it('admits when every read failed rather than answering from nothing', () => {
    const answer = planner.answer({
      question: 'برنامهٔ امروز',
      plan,
      now: NOW,
      results: [
        { tool: 'calendar.entries', data: null, error: 'TOOL_FAILED' },
        { tool: 'tasks.list', data: null, error: 'TOOL_FAILED' },
      ],
    });
    expect(answer.answer).toBe('خواندن داده‌ها ممکن نشد.');
  });

  it('says nothing was created when it proposes a task', () => {
    const proposePlan = planner.plan('یادم باشه فردا گزارش بنویسم', NOW);
    const answer = planner.answer({ question: 'یادم باشه فردا گزارش بنویسم', plan: proposePlan, now: NOW, results: [] });
    expect(answer.answer).toContain('تأیید');
    expect(answer.citations).toHaveLength(0);
  });

  it('says private notes are excluded when a search comes back empty', () => {
    const notePlan = planner.plan('یادداشت پروژه', NOW);
    const answer = planner.answer({
      question: 'یادداشت پروژه',
      plan: notePlan,
      now: NOW,
      results: [{ tool: 'notes.search', data: { notes: [] } }],
    });
    expect(answer.answer).toContain('خصوصی');
  });
});

describe('AgentAskService', () => {
  const user = { userId: '11111111-1111-1111-1111-111111111111', scopes: ['tasks.read', 'calendar.read', 'notes.read'] };

  function harness(invoke: (name: string) => Promise<unknown>) {
    const invoked: string[] = [];
    const finished: string[] = [];
    const router = {
      invoke: async (name: string) => {
        invoked.push(name);
        return invoke(name);
      },
    };
    const runs = {
      begin: async () => ({ userId: user.userId, scopes: user.scopes, runId: 'run-1', correlationId: 'corr-1' }),
      finish: async (_id: string, status: string) => {
        finished.push(status);
      },
    };
    const proposals = {
      propose: async (_user: string, _scopes: string[], tool: string, input: Record<string, unknown>) => ({
        id: 'p1',
        tool,
        summary: `ساخت کار «${String(input.title)}»`,
        expires_at: new Date(Date.now() + 900_000),
      }),
    };
    return { service: new AgentAskService(router as never, runs as never, proposals as never, { configured: false, allowed: async () => false, configuredFor: async () => false, chooseToolFor: async () => null, chooseTool: async () => null, model: null } as never, new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never)), invoked, finished };
  }

  it('answers a supported question from the tools it planned', async () => {
    const { service, invoked, finished } = harness(async (name) =>
      name === 'tasks.list'
        ? { data: { tasks: [{ id: 't1', title: 'گزارش', status: 'READY', due_date: null }] } }
        : { data: { entries: [] } },
    );

    const result = await service.ask(user, 'برنامهٔ امروز چیست؟', 'fa');
    expect(invoked).toEqual(['calendar.entries', 'tasks.list']);
    expect(result.intent).toBe('TODAY');
    expect(result.answer).toContain('گزارش');
    expect(result.run_id).toBe('run-1');
    expect(finished).toEqual(['COMPLETED']);
  });

  it('never plans more than four reads in one turn', async () => {
    expect(MAX_CALLS_PER_TURN).toBe(4);
    const { service } = harness(async () => ({ data: { tasks: [], entries: [], labels: [] } }));
    const result = await service.ask(user, 'خلاصهٔ هفته را بده', 'fa');
    expect(result.tool_calls.length).toBeLessThanOrEqual(MAX_CALLS_PER_TURN);
  });

  it('reports a failed read instead of aborting the answer', async () => {
    const { service } = harness(async (name) => {
      if (name === 'calendar.entries') throw new Error('boom');
      return { data: { tasks: [{ id: 't1', title: 'گزارش', status: 'READY', due_date: null }] } };
    });

    const result = await service.ask(user, 'برنامهٔ امروز', 'fa');
    expect(result.answer).toContain('گزارش');
    const failed = result.tool_calls.find((call) => call.tool === 'calendar.entries');
    expect(failed?.status).toBe('FAILED');
    expect(failed?.error).toBe('TOOL_FAILED');
  });

  it('answers an unsupported question without calling a tool', async () => {
    const { service, invoked } = harness(async () => ({ data: {} }));
    const result = await service.ask(user, 'هوا چطور است؟', 'fa');
    expect(invoked).toHaveLength(0);
    expect(result.intent).toBe('UNSUPPORTED');
    expect(result.tool_calls).toHaveLength(0);
  });

  it('proposes a write instead of performing it', async () => {
    const { service, invoked } = harness(async () => ({ data: {} }));
    const result = await service.ask(user, 'یادم باشه فردا گزارش بنویسم', 'fa');
    expect(result.intent).toBe('PROPOSE_TASK');
    expect(invoked).toHaveLength(0);
    expect(result.proposal).toMatchObject({ id: 'p1', tool: 'tasks.create' });
    expect(result.answer).toContain('پیشنهاد');
  });

  it('trims an over-long question instead of sending it', async () => {
    const { service } = harness(async () => ({ data: { tasks: [], entries: [] } }));
    const result = await service.ask(user, `امروز ${'ا'.repeat(1000)}`, 'fa');
    expect(result.intent).toBe('TODAY');
  });
});