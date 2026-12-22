import { AgentAskService } from './agent-ask.service';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';

/**
 * A3.5/A3.6 — the fallback's wiring, without a network.
 *
 * The provider itself is tested at its boundary (`llm/llm-client.spec.ts`). What is
 * tested here is the decision *around* it: when it is consulted, what happens to its
 * answer, and — the part that matters most — that a refusal from it is still a
 * refusal, never a guess.
 */

const user = { userId: 'u1', scopes: ['tasks.read', 'tasks.write', 'notes.read'] };

const READ_TOOLS = [
  { name: 'tasks.list', kind: 'read', description: 'List tasks' },
  { name: 'labels.list', kind: 'read', description: 'List labels' },
];
const WRITE_TOOLS = [{ name: 'notes.create', kind: 'write', description: 'Create a note' }];

function harness(options: {
  choice?: { tool: string; input: Record<string, unknown> } | null;
  allowed?: boolean;
  configured?: boolean;
  throws?: boolean;
}) {
  const consulted: string[] = [];
  const invoked: string[] = [];
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];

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
    configured: options.configured ?? true,
    model: 'deepseek-v4-flash',
    allowed: async () => options.allowed ?? true,
    chooseTool: async (question: string) => {
      consulted.push(question);
      if (options.throws) throw new Error('Provider answered 500');
      return options.choice ?? null;
    },
    configuredFor: async () => llm.configured,
    modelFor: async () => llm.model,
    chooseToolFor: async (_userId: string, question: string) => llm.chooseTool(question),
  };

  return {
    service: new AgentAskService(router as never, runs as never, proposals as never, llm as never, new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never)),
    consulted,
    invoked,
    proposed,
  };
}

describe('assistant — external fallback', () => {
  it('asks the provider for a Persian question the local planner cannot read', async () => {
    const { service, consulted } = harness({ choice: { tool: 'tasks.list', input: {} } });

    const result = await service.ask(user, 'چند تا کار باز دارم؟', 'fa');

    expect(consulted).toHaveLength(1);
    expect(result.planner).toBe('rule-based+deepseek-v4-flash');
    // The answer is rendered from the tool result by a template here -- the model
    // never saw the tasks, so it cannot have written this sentence.
    expect(result.answer).toContain('گزارش');
  });

  it('does not call the provider when the user has not consented', async () => {
    const { service, consulted } = harness({ allowed: false, choice: { tool: 'tasks.list', input: {} } });

    const result = await service.ask(user, 'چند تا کار باز دارم؟', 'fa');

    expect(consulted).toHaveLength(0);
    expect(result.planner).toBe('rule-based-v1');
  });

  it('keeps the local refusal when the provider fails', async () => {
    const { service, invoked } = harness({ throws: true });

    const result = await service.ask(user, 'قیمت دلار چنده؟', 'fa');

    expect(invoked).toHaveLength(0);
    expect(result.planner).toBe('rule-based-v1');
    // A failure is not an answer: the user gets the honest local sentence.
    expect(result.answer).toContain('می‌فهمد');
  });

  it('turns a write choice into a proposal, never an execution', async () => {
    const { service, proposed, invoked } = harness({
      choice: { tool: 'notes.create', input: { content: 'یادداشت از مدل' } },
    });

    // Deliberately outside what the rule-based planner reads: the point of this test
    // is the fallback's handling of a write choice, not the planner's vocabulary.
    const result = await service.ask(user, 'blah blah blah', 'fa');

    expect(invoked).toHaveLength(0);
    expect(proposed).toEqual([{ tool: 'notes.create', input: { content: 'یادداشت از مدل' } }]);
    expect(result.proposal).toMatchObject({ tool: 'notes.create' });
  });

  it('never consults the provider for a question the local planner already answered', async () => {
    const { service, consulted } = harness({ choice: { tool: 'tasks.list', input: {} } });

    const result = await service.ask(user, 'برنامه امروز چیه؟', 'fa');

    expect(consulted).toHaveLength(0);
    expect(result.planner).toBe('rule-based-v1');
  });
});
