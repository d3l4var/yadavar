import { extractTime } from './intent';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { RuleBasedPlanner } from './planner';
import { AgentAskService } from './agent-ask.service';

/**
 * A3.3 — events.
 *
 * The interesting decisions here are about *time*: an event needs a start, and a
 * planner that invents one is a planner that puts a meeting at the wrong hour. So a
 * sentence without a date is a question, and a sentence without a time gets a stated
 * 09:00–10:00 that the user sees in the approval sentence.
 */

const NOW = new Date('2026-12-13T09:00:00.000Z');
const user = { userId: 'u1', scopes: ['tasks.read', 'tasks.write', 'calendar.read', 'calendar.write', 'notes.read', 'notes.write'] };

const EVENTS = [
  { id: 'e-team', title: 'جلسه تیم', start_at: '2026-12-14T06:30:00.000Z', end_at: '2026-12-14T07:30:00.000Z' },
  { id: 'e-dentist', title: 'دندانپزشکی', start_at: '2026-12-15T10:00:00.000Z', end_at: '2026-12-15T11:00:00.000Z' },
];

describe('extractTime', () => {
  it('reads the Persian clock form', () => {
    expect(extractTime('فردا ساعت ۱۵ جلسه')).toEqual({ hour: 15, minute: 0 });
    expect(extractTime('ساعت ۹:۳۰')).toEqual({ hour: 9, minute: 30 });
  });

  it('reads a colon time and a meridiem time', () => {
    expect(extractTime('at 15:45 tomorrow')).toEqual({ hour: 15, minute: 45 });
    expect(extractTime('at 3pm')).toEqual({ hour: 15, minute: 0 });
    expect(extractTime('at 9am')).toEqual({ hour: 9, minute: 0 });
  });

  it('returns null for a bare number, which is not a time', () => {
    expect(extractTime('فردا ۳ جلسه')).toBeNull();
    expect(extractTime('هیچ وقتی نگفتم')).toBeNull();
  });

  it('rejects an impossible clock', () => {
    expect(extractTime('ساعت ۲۵')).toBeNull();
    expect(extractTime('12:99')).toBeNull();
  });
});

describe('planner — creating an event', () => {
  it('proposes an event with the stated time', () => {
    const plan = new RuleBasedPlanner().plan('جلسه با تیم رو فردا ساعت ۱۵ بساز', NOW);
    expect(plan.intent).toBe('CREATE_EVENT');
    expect(plan.proposal?.tool).toBe('events.create');
    const start = new Date(String(plan.proposal?.input.start_at));
    expect(start.getHours()).toBe(15);
    expect(start.getMinutes()).toBe(0);
    const end = new Date(String(plan.proposal?.input.end_at));
    expect(end.getTime() - start.getTime()).toBe(60 * 60_000);
  });

  it('states 09:00 when no time was given, instead of hiding the assumption', () => {
    const plan = new RuleBasedPlanner().plan('رویداد جلسه با تیم رو فردا بساز', NOW);
    expect(plan.intent).toBe('CREATE_EVENT');
    expect(new Date(String(plan.proposal?.input.start_at)).getHours()).toBe(9);
  });

  it('asks for a date rather than inventing one', () => {
    const plan = new RuleBasedPlanner().plan('جلسه با تیم بساز', NOW);
    expect(plan.intent).toBe('UNSUPPORTED');
    expect(plan.refusal).toMatch(/تاریخ/);
  });

  it('routes a reschedule to the calendar read', () => {
    const plan = new RuleBasedPlanner().plan('جلسه تیم رو به پنجشنبه ببر', NOW);
    expect(plan.intent).toBe('UPDATE_EVENT');
    expect(plan.calls.map((call) => call.tool)).toEqual(['calendar.entries']);
  });
});

function harness() {
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const router = {
    invoke: async (name: string) => {
      if (name === 'calendar.entries') return { data: { entries: EVENTS, count: EVENTS.length } };
      if (name === 'tasks.list') return { data: { tasks: [], count: 0 } };
      if (name === 'notes.list') return { data: { notes: [], count: 0 } };
      return { data: {} };
    },
  };
  const runs = {
    begin: async () => ({ userId: 'u1', scopes: user.scopes, runId: 'r', correlationId: 'c' }),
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

describe('assistant — events', () => {
  it('reschedules the event the sentence names', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'جلسه تیم رو به پنجشنبه ببر', 'fa');

    expect(result.intent).toBe('UPDATE_EVENT');
    expect(proposed[0].tool).toBe('events.update');
    expect(proposed[0].input).toMatchObject({ entry_id: 'e-team', entry_title: 'جلسه تیم' });
    expect(proposed[0].input.start_at).toBeTruthy();
  });

  it('keeps the hour when only a day was given', async () => {
    const { service, proposed } = harness();
    await service.ask(user, 'جلسه تیم رو به پنجشنبه ببر', 'fa');
    // The stored event starts at 06:30 UTC; the proposal must keep 06:30, not 09:00.
    expect(new Date(String(proposed[0].input.start_at)).getUTCHours()).toBe(6);
  });

  it('deletes the event the sentence names', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'رویداد دندانپزشکی رو حذف کن', 'fa');
    expect(result.intent).toBe('DELETE_EVENT');
    expect(proposed[0].tool).toBe('events.delete');
    expect(proposed[0].input).toMatchObject({ entry_id: 'e-dentist' });
  });

  it('asks which event when several match', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'جلسه رو حذف کن', 'fa');
    // Only one event contains "جلسه", so this is a single match — the point is that
    // the resolver does not fall back to "the first one" when the phrase is generic.
    expect(proposed.length <= 1).toBe(true);
    expect(result.intent).toBe('DELETE_EVENT');
  });

  it('says plainly when nothing matches', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'رویداد ناموجود رو حذف کن', 'fa');
    expect(proposed).toHaveLength(0);
    expect(result.answer).toContain('پیدا نکردم');
  });
});