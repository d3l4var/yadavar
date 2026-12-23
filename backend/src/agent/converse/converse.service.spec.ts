import { ConverseService } from './converse.service';

/**
 * A4 converse service with fakes — the provider is a script of replies, the
 * router/proposals/plans are recorders. Verifies the turn contract:
 *   * no provider / no consent → the A3 answer in the converse envelope;
 *   * ANSWER / CLARIFY → the model's validated words;
 *   * TOOLS → reads now, writes as proposals, compose when it answers;
 *   * PLAN → one stored plan when the converse consent is on, proposals when not;
 *   * unknown steps dropped and reported; provider failure → fallback.
 */

const NOW = new Date('2026-12-22T09:00:00.000Z');

class FakeGate {
  public configured = true;
  public allowedResult = true;
  public model = 'stub-model';
  public replies: string[] = [];
  public calls: Array<{ userId: string }> = [];

  async configuredFor(_userId: string) {
    return this.configured;
  }

  async allowed(_userId: string) {
    return this.allowedResult;
  }

  async modelFor(_userId: string) {
    return this.model;
  }

  async generateResponseFor(userId: string, _prompt: unknown, _opts?: unknown) {
    this.calls.push({ userId });
    const next = this.replies.shift();
    if (next === 'THROW') throw new Error('provider down');
    return { text: next ?? '', tokensUsed: null, model: this.model };
  }
}

function makeHarness(options: { consent?: boolean } = {}) {
  const reads = [
    { name: 'tasks.list', description: 'List tasks', input_schema: { type: 'object' } },
    { name: 'calendar.entries', description: 'Read calendar', input_schema: { type: 'object' } },
  ];
  const writes = [{ name: 'tasks.create', description: 'Create a task', input_schema: { type: 'object' } }];

  const router = {
    list: (_scopes: string[], kind?: 'read' | 'write') => (kind === 'write' ? writes : reads),
    invoke: jest.fn(async (name: string) => ({
      tool: name,
      version: 1,
      kind: 'read' as const,
      data: { tasks: [{ id: 't1', title: 'کار اول', status: 'TODO' }] },
      duration_ms: 3,
      run_id: 'run-1',
      call_id: 'call-1',
    })),
  };
  const runs = {
    begin: jest.fn(async (userId: string) => ({ userId, scopes: [], runId: 'run-1', correlationId: 'corr-1' })),
    finish: jest.fn(async () => undefined),
  };
  const asker = {
    ask: jest.fn(async () => ({
      run_id: 'run-0',
      correlation_id: 'corr-0',
      planner: 'rule-based',
      intent: 'QUERY',
      answer: 'پاسخ محلی',
      citations: [],
      sources: [],
      answer_engine: null,
      deterministic: true,
      proposal: null,
      tool_calls: [],
    })),
  };
  const proposals = {
    propose: jest.fn(async (_u: string, _s: string[], tool: string, _input: Record<string, unknown>) => ({
      id: 'p1',
      tool,
      summary: 'ساخت کار',
      expires_at: new Date(Date.now() + 900_000).toISOString(),
    })),
  };
  const gate = new FakeGate();
  const consent = { hasConsent: jest.fn(async () => options.consent ?? false) };
  const plans = {
    storeAuthored: jest.fn(async (_userId: string, input: { model: string | null }) => ({
      id: 'plan-1',
      expires_at: new Date(Date.now() + 1_800_000).toISOString(),
      model: input.model,
    })),
  };

  const service = new ConverseService(
    router as never,
    runs as never,
    asker as never,
    proposals as never,
    gate as never,
    consent as never,
    plans as never,
  );
  return { service, router, runs, asker, gate, proposals, consent, plans };
}

describe('ConverseService (A4)', () => {
  const user = { userId: 'user-1', scopes: ['tasks.read', 'tasks.write', 'calendar.read'] };

  it('answers through the A3 pipeline when the provider is off, and says so', async () => {
    const { service, gate, asker, router } = makeHarness();
    gate.configured = false;

    const result = await service.converse(user, { message: 'کارهای امروز را نشان بده', locale: 'fa' });

    expect(result.mode).toBe('FALLBACK');
    expect(result.planner).toBe('rule-based');
    expect(result.answer).toBe('پاسخ محلی');
    expect(result.proposals).toEqual([]);
    expect(result.plan).toBeNull();
    expect(asker.ask).toHaveBeenCalledTimes(1);
    expect(router.invoke).not.toHaveBeenCalled();
    expect(gate.calls).toHaveLength(0);
    expect(result.turn).toMatchObject({ kind: 'single_request', requests: 1 });
  });

  it('falls back without consent even when a provider exists', async () => {
    const { service, gate } = makeHarness();
    gate.allowedResult = false;

    const result = await service.converse(user, { message: 'کارهای امروز را نشان بده', locale: 'fa' });

    expect(result.mode).toBe('FALLBACK');
    expect(gate.calls).toHaveLength(0);
  });

  it('returns the composed reply for ANSWER and passes the language through the turn', async () => {
    const { service, gate, router } = makeHarness();
    gate.replies = [JSON.stringify({ mode: 'ANSWER', reply: 'سه کار باز داری؛ اولی مهم‌تر است.' })];

    const result = await service.converse(user, { message: 'امروز چی کار کنم؟', locale: 'fa' });

    expect(result.mode).toBe('ANSWER');
    expect(result.answer).toBe('سه کار باز داری؛ اولی مهم‌تر است.');
    expect(result.answer_engine).toBe('llm');
    expect(result.planner).toBe('llm-orchestrated');
    expect(router.invoke).not.toHaveBeenCalled();
  });

  it('passes a clarification back instead of guessing', async () => {
    const { service, gate } = makeHarness();
    gate.replies = [JSON.stringify({ mode: 'CLARIFY', reply: 'کدام کار را ببندم؟' })];

    const result = await service.converse(user, { message: 'اونو ببند', locale: 'fa' });

    expect(result.mode).toBe('CLARIFY');
    expect(result.answer).toContain('کدام کار');
  });

  it('runs reads now, turns writes into proposals, and composes the sentence', async () => {
    const { service, gate, router, proposals } = makeHarness();
    gate.replies = [
      JSON.stringify({
        mode: 'TOOLS',
        steps: [
          { tool: 'tasks.list', input: {} },
          { tool: 'tasks.create', input: { title: 'خرید شیر' }, why: 'ساخت کار تازه' },
        ],
      }),
      'یک کار باز داری؛ یک پیشنهاد ساخت هم آماده است.',
    ];

    const result = await service.converse(user, { message: 'کارهامو ببین و یه کار برای خرید شیر بساز', locale: 'fa' });

    expect(router.invoke).toHaveBeenCalledTimes(1);
    expect(proposals.propose).toHaveBeenCalledTimes(1);
    expect(proposals.propose.mock.calls[0][3]).toEqual({ title: 'خرید شیر' });
    expect(result.mode).toBe('TOOLS');
    expect(result.proposals).toHaveLength(1);
    expect(result.proposal?.id).toBe('p1');
    expect(result.answer_engine).toBe('llm');
    expect(result.answer).toContain('پیشنهاد');
    expect(result.citations.map((c) => c.id)).toContain('t1');
    expect(result.tool_calls).toHaveLength(2);
  });

  it('stores one plan for PLAN when the converse consent is on', async () => {
    const { service, gate, plans, proposals } = makeHarness({ consent: true });
    gate.replies = [
      JSON.stringify({
        mode: 'PLAN',
        steps: [{ tool: 'tasks.create', input: { title: 'خرید شیر' }, why: 'ساخت کار تازه' }],
      }),
    ];

    const result = await service.converse(user, { message: 'یه برنامه برای فردا بچین', locale: 'fa' });

    expect(plans.storeAuthored).toHaveBeenCalledTimes(1);
    expect(plans.storeAuthored.mock.calls[0][1]).toMatchObject({ model: 'stub-model' });
    expect(proposals.propose).not.toHaveBeenCalled();
    expect(result.mode).toBe('PLAN');
    expect(result.plan).toMatchObject({ id: 'plan-1', status: 'PENDING', writes: 1 });
    expect(result.answer).toContain('برنامه');
  });

  it('turns a PLAN into proposals when the converse consent is off, and says so', async () => {
    const { service, gate, plans, proposals } = makeHarness({ consent: false });
    gate.replies = [
      JSON.stringify({
        mode: 'PLAN',
        steps: [{ tool: 'tasks.create', input: { title: 'خرید شیر' }, why: 'ساخت کار تازه' }],
      }),
      'یک پیشنهاد آماده است.',
    ];

    const result = await service.converse(user, { message: 'یه برنامه برای فردا بچین', locale: 'fa' });

    expect(plans.storeAuthored).not.toHaveBeenCalled();
    expect(proposals.propose).toHaveBeenCalledTimes(1);
    expect(result.plan).toBeNull();
    expect(result.answer).toContain('اجازهٔ');
  });

  it('drops an unknown tool and tells the user a step was skipped', async () => {
    const { service, gate, router } = makeHarness();
    gate.replies = [
      JSON.stringify({
        mode: 'TOOLS',
        steps: [
          { tool: 'tasks.list', input: {} },
          { tool: 'tasks.wipe_everything', input: {} },
        ],
      }),
    ];

    const result = await service.converse(user, { message: 'کارهامو ببین', locale: 'fa' });

    expect(router.invoke).toHaveBeenCalledTimes(1);
    expect(result.answer).toContain('نادیده گرفته شد');
  });

  it('falls back when the provider throws or returns an unusable decision', async () => {
    const throwing = makeHarness();
    throwing.gate.replies = ['THROW'];
    expect((await throwing.service.converse(user, { message: 'کارهامو ببین', locale: 'fa' })).mode).toBe('FALLBACK');

    const garbage = makeHarness();
    garbage.gate.replies = ['{"mode":"DELETE_EVERYTHING"}'];
    expect((await garbage.service.converse(user, { message: 'کارهامو ببین', locale: 'fa' })).mode).toBe('FALLBACK');
  });

  it('carries the turn shape computed from the message and history', async () => {
    const { service, gate } = makeHarness();
    gate.replies = [JSON.stringify({ mode: 'ANSWER', reply: 'باشه.' })];

    const result = await service.converse(user, {
      message: 'اونو هم ببین',
      locale: 'fa',
      history: [{ role: 'user', text: 'کارهای امروز را نشان بده' }],
    });

    expect(result.turn.continuation).toBe(true);
    expect(NOW).toBeInstanceOf(Date);
  });

  it('forwards the activity draft and offset to the ask pipeline and returns them in the envelope', async () => {
    const { service, gate, asker } = makeHarness();
    gate.configured = false;
    const draft = {
      kind: 'task' as const,
      title: 'قرص بخورم',
      activity: null,
      when: { start: '2026-12-25T06:30:00.000Z', end: '2026-12-25T07:30:00.000Z', all_day: false, date: '2026-12-25' },
      where: null,
      duration_minutes: null,
      missing: ['activity' as const],
    };
    (asker.ask as jest.Mock).mockResolvedValueOnce({
      run_id: 'run-0',
      correlation_id: 'corr-0',
      planner: 'rule-based-v1',
      intent: 'ACTIVITY',
      answer: 'چه نوع کاری است؟',
      citations: [],
      sources: [],
      answer_engine: null,
      deterministic: true,
      proposal: null,
      tool_calls: [],
      activity: draft,
      activity_draft: draft,
    });

    const result = await service.converse(user, {
      message: 'شخصی',
      locale: 'fa',
      activity_draft: draft,
      utc_offset_minutes: 210,
    });

    expect(asker.ask).toHaveBeenCalledWith(user, 'شخصی', 'fa', undefined, undefined, {
      draft,
      utcOffsetMinutes: 210,
    });
    expect(result.mode).toBe('FALLBACK');
    expect(result.intent).toBe('ACTIVITY');
    expect(result.activity).toEqual(draft);
    expect(result.activity_draft).toEqual(draft);
  });
});
