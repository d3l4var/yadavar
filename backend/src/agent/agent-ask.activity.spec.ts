import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { AgentAskService } from './agent-ask.service';
import type { ActivityShape } from './activity/activity-shape';

/**
 * Activity details through the assistant: one line in, کار/فعالیت/زمان/مکان out.
 *
 * While a main detail is missing the answer is the question and the draft rides
 * with it; the next turn sends the draft back and fills the gap; once complete
 * the write becomes a proposal that carries the details. The clock and the UTC
 * offset are injected: NOW is Wednesday 2026-12-23 11:30 in Tehran (+210).
 */

const NOW = new Date('2026-12-23T08:00:00.000Z');
const user = { userId: '11111111-1111-1111-1111-111111111111', scopes: ['tasks.read', 'tasks.write', 'notes.read', 'notes.write', 'calendar.write'] };

function harness() {
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const router = { invoke: async () => ({ data: { tasks: [], notes: [], entries: [], labels: [] } }) };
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
  const llm = {
    configured: false,
    allowed: async () => false,
    configuredFor: async () => false,
    chooseToolFor: async () => null,
    chooseTool: async () => null,
    model: null,
  };
  const counsel = new CounselOrchestrator(
    { retrieve: async () => [] } as never,
    { configured: false, allowed: async () => false, configuredFor: async () => false } as never,
    { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never,
  );
  const service = new AgentAskService(
    router as never,
    runs as never,
    proposals as never,
    llm as never,
    counsel,
  );
  return { service, proposed };
}

const ask = (service: AgentAskService, text: string, draft?: ActivityShape | null) =>
  service.ask(user, text, 'fa', undefined, undefined, { draft, utcOffsetMinutes: 210, now: NOW });

describe('activity details through /agent/ask', () => {
  it('a complete Persian line becomes an event proposal carrying کار، زمان و مکان', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'فردا ساعت ۵ عصر جلسه با علی در دفتر');

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(result.activity_draft).toBeNull();
    expect(result.activity).toMatchObject({ kind: 'event', title: 'جلسه با علی', activity: 'meeting', where: 'دفتر' });
    expect(proposed).toHaveLength(1);
    expect(proposed[0]).toEqual({
      tool: 'events.create',
      input: {
        title: 'جلسه با علی',
        start_at: '2026-12-24T13:30:00.000Z', // 17:00 Tehran
        end_at: '2026-12-24T14:30:00.000Z',
        location: 'دفتر',
      },
    });
    expect(result.proposal).toMatchObject({ tool: 'events.create' });
    expect(result.answer).toContain('مکان: دفتر');
  });

  it('a place-less event still proposes — the missing place is a follow-up gap, not a blocker', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'فردا ساعت ۵ عصر جلسه با علی');

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(result.activity_draft).toBeNull();
    expect(result.activity).toMatchObject({ kind: 'event', where: null, missing: ['where'] });
    expect(proposed[0]).toEqual({
      tool: 'events.create',
      input: {
        title: 'جلسه با علی',
        start_at: '2026-12-24T13:30:00.000Z',
        end_at: '2026-12-24T14:30:00.000Z',
      },
    });
  });

  it('a missing time stops the proposal, asks «چه زمانی», and the next turn fills it from the draft', async () => {
    const { service, proposed } = harness();
    const first = await ask(service, 'جلسه با علی در دفتر');

    expect(first.proposal).toBeNull();
    expect(first.answer).toContain('چه زمانی');
    expect(proposed).toHaveLength(0);
    const draft = first.activity_draft as ActivityShape;
    // Without a time a meeting is still a task; the time turn upgrades it to an event.
    expect(draft).toMatchObject({ kind: 'task', title: 'جلسه با علی', where: 'دفتر', when: null });

    const second = await ask(service, 'فردا ساعت ۵ عصر', draft);

    expect(second.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(second.activity_draft).toBeNull();
    expect(second.activity).toMatchObject({ kind: 'event' });
    expect(proposed[0]).toEqual({
      tool: 'events.create',
      input: {
        title: 'جلسه با علی',
        start_at: '2026-12-24T13:30:00.000Z',
        end_at: '2026-12-24T14:30:00.000Z',
        location: 'دفتر',
      },
    });
  });

  it('a task line puts the place into context and the clock into the due date', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'فردا ساعت ۹ صبح مطالعه در کتابخانه');

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(proposed[0]).toEqual({
      tool: 'tasks.create',
      input: {
        title: 'مطالعه',
        due_date: '2026-12-24T05:30:00.000Z', // 09:00 Tehran
        context: 'کتابخانه',
      },
    });
  });

  it('a line with a time but no activity asks for the activity instead of guessing', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'فردا ساعت ۹ صبح قرص بخورم');

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(result.proposal).toBeNull();
    expect(proposed).toHaveLength(0);
    expect(result.answer).toContain('چه نوع کاری');
    expect((result.activity_draft as ActivityShape).missing).toEqual(['activity']);
  });

  it('a note line is complete with its title and proposes a note', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'یادداشت کن: ایده برای پروژه');

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(proposed[0]).toEqual({ tool: 'notes.create', input: { content: 'ایده برای پروژه' } });
    expect(result.activity_draft).toBeNull();
  });

  it('an ordinary question is not hijacked by the activity flow', async () => {
    const { service, proposed } = harness();
    const result = await ask(service, 'برنامهٔ امروز');

    expect(result.intent).not.toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(proposed).toHaveLength(0);
  });

  it('a pending draft does not hijack the next turn when it is a real question', async () => {
    const { service, proposed } = harness();
    const first = await ask(service, 'فردا ساعت ۹ صبح قرص بخورم');
    const draft = first.activity_draft as ActivityShape;
    expect(draft).toBeTruthy();

    const query = await ask(service, 'کارهای امروز را نشان بده', draft);

    // The planner read it as a query: the draft is neither merged nor echoed back.
    expect(query.intent).not.toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT|CREATE_NOTE)$/);
    expect(query.activity_draft ?? null).toBeNull();
    expect(proposed).toHaveLength(0);
  });

  it('a draft with an unreadable when is sanitised instead of producing a bad proposal', async () => {
    const { service, proposed } = harness();
    const draft = {
      kind: 'event' as const,
      title: 'جلسه با علی',
      activity: 'meeting' as const,
      when: { start: 'not-a-date', end: 'also-not', all_day: false, date: 'x' },
      where: 'دفتر',
      duration_minutes: null,
      missing: [] as ActivityShape['missing'],
    };

    const result = await ask(service, 'فردا ساعت ۵ عصر', draft);

    // The bad time was dropped, the answer supplies a valid one.
    expect(result.activity).toMatchObject({ kind: 'event', where: 'دفتر' });
    expect(proposed[0].tool).toBe('events.create');
    expect(new Date(String(proposed[0].input.start_at)).toString()).not.toBe('Invalid Date');
  });

  it('answers an English line in English', async () => {
    const { service } = harness();
    const result = await service.ask(user, 'tomorrow at 9am meeting with Sara at the office', 'en', undefined, undefined, {
      utcOffsetMinutes: 210,
    });

    expect(result.intent).toMatch(/^(ACTIVITY|PROPOSE_TASK|CREATE_EVENT)$/);
    expect(result.answer).toContain('Work: meeting with Sara');
    expect(result.answer).toContain('The details are complete');
  });

  it('a cancel word drops the pending draft instead of asking again', async () => {
    const { service, proposed } = harness();
    const first = await ask(service, 'فردا ساعت ۹ صبح قرص بخورم');
    const draft = first.activity_draft as ActivityShape;
    expect(draft).toBeTruthy();

    const cancelled = await ask(service, 'بی‌خیال', draft);

    expect(cancelled.activity).toBeNull();
    expect(cancelled.activity_draft).toBeNull();
    expect(cancelled.proposal).toBeNull();
    expect(cancelled.answer).toContain('بی‌خیال');
    expect(proposed).toHaveLength(0);
  });
});
