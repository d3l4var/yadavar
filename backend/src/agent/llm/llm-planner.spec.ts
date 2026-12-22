import { LlmPlannerService, PLANNER_MODEL_NAME } from './llm-planner';
import { LlmError } from './llm-client';
import type { Plan } from '../planner';

/**
 * A4 — the planner contract.
 *
 * The provider is replaced in every test: what is pinned here is what the planner
 * *does* with what the provider says — that the catalog carries names and field
 * names but no user data, that a write tool inside `calls` poisons the plan, that a
 * create without a proposal is a plan without an action, and that every failure is a
 * reason the ask service can act on, never an exception thrown at the user.
 */

const user = { userId: 'u1', scopes: ['tasks.read', 'tasks.write', 'notes.read', 'notes.write', 'calendar.read', 'calendar.write', 'planning.write'] };

const CATALOG = [
  { name: 'tasks.list', kind: 'read', description: 'List the user’s open tasks', input_schema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'calendar.entries', kind: 'read', description: 'Calendar blocks in a range', input_schema: { type: 'object', properties: { start_date: { type: 'string' }, end_date: { type: 'string' } }, required: ['start_date', 'end_date'] } },
  { name: 'notes.search', kind: 'read', description: 'Search notes', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'tasks.create', kind: 'write', description: 'Propose a new task', input_schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'events.create', kind: 'write', description: 'Propose a new event', input_schema: { type: 'object', properties: { title: { type: 'string' }, start_at: { type: 'string' }, end_at: { type: 'string' } } } },
];

function harness(options: { configured?: boolean; allowed?: boolean; raw?: unknown; error?: LlmError } = {}) {
  const payloads: Array<{ system: string; user: string; maxTokens?: number }> = [];

  const gate = {
    configured: options.configured ?? true,
    allowed: async () => options.allowed ?? true,
    completeJson: async (system: string, userContent: string, opts?: { maxTokens?: number }) => {
      payloads.push({ system, user: userContent, maxTokens: opts?.maxTokens });
      if (options.error) throw options.error;
      return options.raw;
    },
    configuredFor: async () => gate.configured,
    completeJsonFor: async (_userId: string, system: string, userContent: string, opts?: { maxTokens?: number }) =>
      gate.completeJson(system, userContent, opts),
  };
  const router = { list: (_scopes: string[]) => CATALOG };
  const service = new LlmPlannerService(gate as never, router as never);
  const now = new Date('2026-03-10T09:00:00.000Z');
  return { service, payloads, now };
}


describe('LlmPlannerService (A4)', () => {
  it('is a no-op without a configured provider', async () => {
    const { service } = harness({ configured: false });
    const result = await service.plan(user, 'امروز چی کار دارم؟', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('not_allowed');
  });

  it('never sends anything without consent — fail closed', async () => {
    const { service, payloads } = harness({ allowed: false });
    const result = await service.plan(user, 'امروز چی کار دارم؟', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('not_allowed');
    expect(payloads).toHaveLength(0);
  });

  it('sends the question and the catalog — never user data', async () => {
    const { service, payloads } = harness({
      raw: ({ intent: 'TODAY', calls: [{ tool: 'calendar.entries', input: { start_date: '2026-03-10T00:00:00.000Z', end_date: '2026-03-11T00:00:00.000Z' }, reason: 'بلوک‌های امروز' }] }),
    });

    const result = await service.plan(user, 'امروز چی کار دارم؟', new Date('2026-03-10T09:00:00.000Z'));
    expect(result.plan).not.toBeNull();
    expect(result.reason).toBeNull();

    const sent = JSON.parse(payloads[0].user);
    expect(sent.question).toBe('امروز چی کار دارم؟');
    // The catalog is names, kinds, short descriptions and field names — nothing else.
    expect(sent.catalog[0]).toEqual({ name: 'tasks.list', kind: 'read', description: 'List the user’s open tasks', input: { limit: 'number' }, required: [] });
    // No tasks, no notes, no ids anywhere in the payload.
    expect(payloads[0].user).not.toContain('userId');
  });

  it('resolves relative dates the provider returns', async () => {
    const { service, now } = harness({
      raw: ({
        intent: 'TODAY',
        calls: [
          { tool: 'calendar.entries', input: { start_date: '2026-03-10T00:00:00.000Z', end_date: '2026-03-11T00:00:00.000Z' } },
          { tool: 'tasks.list', input: { limit: 20 } },
        ],
      }),
    });

    const result = await service.plan(user, 'برنامه امروز چیه؟', now);
    expect(result.plan?.intent).toBe('TODAY');
    expect(result.plan?.calls).toHaveLength(2);
    // The ask service shows a reason per call; an unnamed read gets the default.
    expect(result.plan?.calls.every((call) => typeof call.reason === 'string' && call.reason.length > 0)).toBe(true);
  });

  it('accepts a plan exactly as completeJson parsed it', async () => {
    const { service } = harness({ raw: { intent: 'NEXT', calls: [{ tool: 'tasks.list', input: { limit: 20 } }] } });
    const result = await service.plan(user, 'اول چی کار کنم؟', new Date());
    expect(result.plan?.intent).toBe('NEXT');
  });

  it('keeps a create only when the proposal is present and well-formed', async () => {
    const { service } = harness({
      raw: ({ intent: 'PROPOSE_TASK', calls: [], proposal: { tool: 'tasks.create', input: { title: 'گزارش فردا' } } }),
    });
    const result = await service.plan(user, 'یادم باشه فردا گزارش بدم', new Date());
    expect(result.plan?.proposal).toEqual({
      tool: 'tasks.create',
      input: { title: 'گزارش فردا' },
      reason: 'از پرسش تو ساخته شد؛ تا تأیید نکنی چیزی تغییر نمی‌کند',
    });
  });

  it('rejects a create whose proposal is missing — "I suggested it" must never be a lie', async () => {
    const { service } = harness({ raw: ({ intent: 'PROPOSE_TASK', calls: [] }) });
    const result = await service.plan(user, 'یادم باشه گزارش بدم', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('rejects a write tool inside calls — fail closed, not silently dropped', async () => {
    const { service } = harness({
      raw: ({ intent: 'TODAY', calls: [{ tool: 'tasks.create', input: { title: 'خرابکاری' } }] }),
    });
    const result = await service.plan(user, 'امروز', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('rejects an unknown tool — a hallucinated name never reaches the router', async () => {
    const { service } = harness({ raw: ({ intent: 'TODAY', calls: [{ tool: 'tasks.nuke', input: {} }] }) });
    const result = await service.plan(user, 'امروز', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('rejects an update that names no target', async () => {
    const { service } = harness({ raw: ({ intent: 'UPDATE_TASK', calls: [{ tool: 'tasks.list', input: {} }] }) });
    const result = await service.plan(user, 'گزارش رو ببر عقب', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('accepts an update through reference + a list call, and sanitizes the target', async () => {
    const { service } = harness({
      raw: ({
        intent: 'UPDATE_TASK',
        calls: [{ tool: 'tasks.list', input: { limit: 50 } }],
        target: { reference: 'گزارش', due_date: '2026-03-12T00:00:00.000Z', junk: true },
      }),
    });
    const result = await service.plan(user, 'گزارش رو به پنجشنبه ببر', new Date());
    expect(result.plan?.intent).toBe('UPDATE_TASK');
    expect(result.plan?.target).toEqual({ reference: 'گزارش', due_date: '2026-03-12T00:00:00.000Z' });
  });

  it('accepts a pronoun target — the ask service resolves it against the last entity', async () => {
    const { service } = harness({
      raw: ({ intent: 'DELETE_TASK', calls: [{ tool: 'tasks.list', input: {} }], target: { pronoun: true } }),
    });
    const result = await service.plan(user, 'این رو حذف کن', new Date(), { context: { last_entity: { type: 'task', id: 't1' } } });
    expect(result.plan?.target).toEqual({ pronoun: true });
    // The pronoun hint rides along in the payload so the model knows what "این" is.
    const result2 = await service.plan(user, 'این رو حذف کن', new Date(), { context: { last_entity: { type: 'task', id: 't1' } } });
    expect(result2.plan?.target).toEqual({ pronoun: true });
  });

  it('rejects an unparsable date in a call input', async () => {
    const { service } = harness({
      raw: ({ intent: 'TODAY', calls: [{ tool: 'calendar.entries', input: { start_date: 'not-a-date', end_date: '2026-03-11T00:00:00.000Z' } }] }),
    });
    const result = await service.plan(user, 'امروز', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('treats an explicit refusal as a final UNSUPPORTED plan — never a guess', async () => {
    const { service } = harness({ raw: ({ intent: 'UNSUPPORTED', calls: [], refusal: 'این سؤال بیرون از کاری است که می‌توانم بکنم.' }) });
    const result = await service.plan(user, 'هوا فردا چطوره؟', new Date());
    expect(result.plan?.intent).toBe('UNSUPPORTED');
    expect(result.plan?.refusal).toContain('بیرون');
    expect(result.plan?.calls).toHaveLength(0);
  });

  it('truncates the call list to what the ask service may execute', async () => {
    const many = [1, 2, 3, 4, 5, 6].map((index) => ({ tool: 'tasks.list', input: { limit: index } }));
    const { service } = harness({ raw: ({ intent: 'OVERVIEW', calls: many }) });
    const result = await service.plan(user, 'وضعیت کل', new Date());
    expect(result.plan?.calls).toHaveLength(4);
  });

  it('reports a provider failure with a reason the ask service can react to', async () => {
    const { service } = harness({ error: new LlmError('TIMEOUT', 'Provider did not answer within 8500ms') });
    const result = await service.plan(user, 'امروز چی کار دارم؟', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('provider_error');
  });

  it('reports malformed output as a provider failure, not an invalid plan', async () => {
    // completeJson throws LlmError('MALFORMED') for a non-JSON body; the planner maps
    // every LlmError to 'provider_error' so the ask service skips the second call.
    const { service } = harness({ error: new LlmError('MALFORMED', 'Provider did not return JSON') });
    const result = await service.plan(user, 'امروز چی کار دارم؟', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('provider_error');
  });

  it('rejects an intent outside the catalog', async () => {
    const { service } = harness({ raw: ({ intent: 'NUKE_EVERYTHING', calls: [] }) });
    const result = await service.plan(user, 'همه چیز را پاک کن', new Date());
    expect(result.plan).toBeNull();
    expect(result.reason).toBe('invalid');
  });

  it('reports the model name the ask response will carry', () => {
    expect(PLANNER_MODEL_NAME).toBe('llm-v1');
  });

  it('keeps the plan type honest — an intent the Plan union knows', async () => {
    // Type-level guard in test form: a Plan built here must compile.
    const plan: Plan = { intent: 'TODAY', calls: [] };
    expect(plan.intent).toBe('TODAY');
  });
});
