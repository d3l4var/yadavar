import { AgentAskService } from './agent-ask.service';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import type { Plan } from './planner';

/**
 * A4 — the planner order, without a network.
 *
 * What is pinned here is the *order of attempts* for one turn: a consented user is
 * planned by the provider, the rule planner answers only when the provider cannot,
 * and a provider failure never becomes a second provider call. The provider itself
 * is tested at its boundary (`llm/llm-client.spec.ts`, `llm/llm-planner.spec.ts`).
 */

const user = { userId: 'u1', scopes: ['tasks.read', 'tasks.write', 'notes.read'] };

const READ_TOOLS = [
  { name: 'tasks.list', kind: 'read', description: 'List tasks', input_schema: { type: 'object', properties: {} } },
  { name: 'labels.list', kind: 'read', description: 'List labels', input_schema: { type: 'object', properties: {} } },
];
const WRITE_TOOLS = [
  { name: 'notes.create', kind: 'write', description: 'Create a note', input_schema: { type: 'object', properties: { content: { type: 'string' } } } },
];

function harness(options: {
  /** What the LLM planner returns for this turn. */
  plannerResult?: { plan: Plan | null; reason: 'not_allowed' | 'provider_error' | 'invalid' | null };
  /** The A3.5 tool-choice fallback result (its gate is the same provider). */
  choice?: { tool: string; input: Record<string, unknown> } | null;
  allowed?: boolean;
  wirePlanner?: boolean;
}) {
  const consulted: string[] = [];
  const invoked: string[] = [];
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const plannerTries: string[] = [];

  const router = {
    list: (_scopes: string[], kind?: 'read' | 'write') => (kind === 'write' ? WRITE_TOOLS : READ_TOOLS),
    invoke: async (name: string) => {
      invoked.push(name);
      return { data: { tasks: [{ id: 't1', title: 'گزارش', status: 'OPEN' }] } };
    },
  };
  const runs = {
    begin: async () => ({ userId: 'u1', scopes: user.scopes, runId: 'r', correlationId: 'c' }),
    finish: async () => undefined,
  };
  const proposals = {
    propose: async (_u: string, _s: string[], tool: string, input: Record<string, unknown>) => {
      proposed.push({ tool, input });
      return { id: 'p1', tool, summary: 'پیشنهاد', expires_at: new Date(Date.now() + 900_000) };
    },
  };
  const llm = {
    configured: true,
    model: 'deepseek-v4-flash',
    allowed: async () => options.allowed ?? true,
    chooseTool: async (question: string) => {
      consulted.push(question);
      return options.choice ?? null;
    },
    configuredFor: async () => llm.configured,
    modelFor: async () => llm.model,
    chooseToolFor: async (_userId: string, question: string) => llm.chooseTool(question),
  };
  const llmPlanner =
    options.wirePlanner === false
      ? undefined
      : {
          plan: async (_u: unknown, question: string) => {
            plannerTries.push(question);
            return options.plannerResult ?? { plan: null, reason: 'not_allowed' as const };
          },
        };

  return {
    service: new AgentAskService(
      router as never,
      runs as never,
      proposals as never,
      llm as never,
      new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never),
      llmPlanner as never,
    ),
    consulted,
    invoked,
    proposed,
    plannerTries,
  };
}

const llmPlan = (plan: Plan) => ({ plan, reason: null });

describe('assistant — planner order (A4)', () => {
  it('a consented user is planned by the provider, and the fallback is skipped', async () => {
    const { service, consulted, invoked, plannerTries } = harness({
      plannerResult: llmPlan({ intent: 'TODAY', calls: [{ tool: 'tasks.list', input: { limit: 20 }, reason: 'کارهای باز' }] }),
    });

    const result = await service.ask(user, 'امروز چی کار دارم؟', 'fa');

    expect(plannerTries).toHaveLength(1);
    expect(result.planner).toBe('llm-v1');
    // The provider planned once; it is never asked again for a tool choice.
    expect(consulted).toHaveLength(0);
    expect(invoked).toEqual(['tasks.list']);
    expect(result.answer).toContain('گزارش');
  });

  it('a provider failure falls back to the rules without a second provider call', async () => {
    const { service, consulted, plannerTries } = harness({
      plannerResult: { plan: null, reason: 'provider_error' },
      choice: { tool: 'tasks.list', input: {} },
    });

    const result = await service.ask(user, 'قیمت دلار چنده؟', 'fa');

    expect(plannerTries).toHaveLength(1);
    // The provider is down: the tool-choice fallback would only stack a second
    // timeout on the same request, so it is skipped entirely.
    expect(consulted).toHaveLength(0);
    expect(result.planner).toBe('rule-based-v1');
    expect(result.answer).toContain('می‌فهمد');
  });

  it('without consent the A3.5 flow stands: rules first, tool choice for the unreadable', async () => {
    const { service, consulted, plannerTries } = harness({
      plannerResult: { plan: null, reason: 'not_allowed' },
      allowed: false,
      choice: { tool: 'tasks.list', input: {} },
    });

    const result = await service.ask(user, 'چند تا کار باز دارم؟', 'fa');

    expect(plannerTries).toHaveLength(1);
    expect(consulted).toHaveLength(0); // gate refuses the choice itself
    expect(result.planner).toBe('rule-based-v1');
  });

  it('without consent and with a provider answer, the fallback applies as before', async () => {
    const { service, consulted, proposed, plannerTries } = harness({
      plannerResult: { plan: null, reason: 'not_allowed' },
      choice: { tool: 'notes.create', input: { content: 'یادداشت از مدل' } },
    });

    const result = await service.ask(user, 'blah blah blah', 'fa');

    expect(plannerTries).toHaveLength(1);
    expect(consulted).toHaveLength(1);
    // A write from the fallback is still a proposal, never an execution.
    expect(proposed).toEqual([{ tool: 'notes.create', input: { content: 'یادداشت از مدل' } }]);
    expect(result.proposal).toMatchObject({ tool: 'notes.create' });
  });

  it('an invalid provider plan falls back to rules, then to the tool choice if rules cannot read it', async () => {
    const { service, consulted, plannerTries } = harness({
      plannerResult: { plan: null, reason: 'invalid' },
      choice: { tool: 'tasks.list', input: {} },
    });

    const result = await service.ask(user, 'چند تا کار باز دارم؟', 'fa');

    expect(plannerTries).toHaveLength(1);
    expect(consulted).toHaveLength(1);
    expect(result.planner).toBe('rule-based+deepseek-v4-flash');
    expect(result.answer).toContain('گزارش');
  });

  it('a provider plan that writes goes through the proposal flow — nothing executes', async () => {
    const { service, invoked, proposed } = harness({
      plannerResult: llmPlan({
        intent: 'PROPOSE_TASK',
        calls: [],
        proposal: { tool: 'notes.create', input: { content: 'خرید نان' }, reason: 'از پرسش' },
      }),
    });

    const result = await service.ask(user, 'یادم باشه خرید نان', 'fa');

    expect(result.planner).toBe('llm-v1');
    expect(invoked).toHaveLength(0);
    expect(proposed).toEqual([{ tool: 'notes.create', input: { content: 'خرید نان' } }]);
    expect(result.proposal).toMatchObject({ tool: 'notes.create', id: 'p1' });
    expect(result.answer).toContain('پیشنهاد');
  });

  it('a provider refusal is the answer — honest, in the user\'s language', async () => {
    const { service, consulted, invoked } = harness({
      plannerResult: llmPlan({ intent: 'UNSUPPORTED', calls: [], refusal: 'این سؤال بیرون از کاری است که می‌توانم بکنم.' }),
    });

    const result = await service.ask(user, 'هوا فردا چطوره؟', 'fa');

    expect(result.planner).toBe('llm-v1');
    expect(consulted).toHaveLength(0);
    expect(invoked).toHaveLength(0);
    expect(result.answer).toContain('بیرون');
  });

  it('an update planned by the provider resolves the record and proposes — never executes', async () => {
    const { service, proposed, invoked } = harness({
      plannerResult: llmPlan({
        intent: 'UPDATE_TASK',
        calls: [{ tool: 'tasks.list', input: { limit: 50 }, reason: 'پیدا کردن مورد' }],
        target: { reference: 'گزارش', due_date: '2026-03-12T00:00:00.000Z' },
      }),
    });

    const result = await service.ask(user, 'گزارش رو به پنجشنبه ببر', 'fa');

    expect(result.planner).toBe('llm-v1');
    expect(invoked).toEqual(['tasks.list']);
    expect(proposed).toHaveLength(1);
    expect(result.proposal).toMatchObject({ tool: 'tasks.update' });
    expect(result.answer).toContain('تأیید');
  });

  it('without the planner wired in, the suite-pinned A3.5 behavior is byte-identical', async () => {
    const { service, consulted } = harness({ wirePlanner: false, choice: { tool: 'tasks.list', input: {} } });

    const result = await service.ask(user, 'چند تا کار باز دارم؟', 'fa');

    expect(consulted).toHaveLength(1);
    expect(result.planner).toBe('rule-based+deepseek-v4-flash');
  });

  it('without the planner wired in, a rule answer never consults the provider', async () => {
    const { service, consulted } = harness({ wirePlanner: false, choice: { tool: 'tasks.list', input: {} } });

    const result = await service.ask(user, 'برنامه امروز چیه؟', 'fa');

    expect(consulted).toHaveLength(0);
    expect(result.planner).toBe('rule-based-v1');
  });
});
