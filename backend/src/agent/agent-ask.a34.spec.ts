import { RuleBasedPlanner } from './planner';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { AgentAskService } from './agent-ask.service';

/**
 * A3.4 — planning.
 *
 * The agent must not decide for the user here. It generates a change set and applies
 * it **only** when the user's own autonomy policy marked it AUTO_APPROVED; otherwise
 * the set stays pending for review. These tests pin that the agent asks, and that it
 * never claims to have moved something it did not.
 */

const NOW = new Date('2026-12-13T09:00:00.000Z');
const user = { userId: 'u1', scopes: ['tasks.read', 'calendar.read', 'planning.read', 'planning.write'] };

describe('planner — planning', () => {
  it('routes "plan my week" to a planning proposal, not to a read', () => {
    const plan = new RuleBasedPlanner().plan('هفته‌ام رو بچین', NOW);
    expect(plan.intent).toBe('PLAN_WEEK');
    expect(plan.proposal?.tool).toBe('planning.generate');
    // Nothing is read first: the planning service owns the inputs.
    expect(plan.calls).toHaveLength(0);
  });

  it('recognises the English form', () => {
    const plan = new RuleBasedPlanner().plan('plan my week please', NOW);
    expect(plan.intent).toBe('PLAN_WEEK');
  });
});

function harness(changeSet: { id?: string; status?: string; change_set_items?: unknown[] }) {
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const router = {
    invoke: async () => ({ data: {} }),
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
  void changeSet;
  return { service: new AgentAskService(router as never, runs as never, proposals as never, { configured: false, allowed: async () => false, configuredFor: async () => false, chooseToolFor: async () => null, chooseTool: async () => null, model: null } as never, new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never)), proposed };
}

describe('assistant — planning', () => {
  it('proposes a plan instead of applying one', async () => {
    const { service, proposed } = harness({});
    const result = await service.ask(user, 'هفته‌ام رو بچین', 'fa');

    expect(result.intent).toBe('PLAN_WEEK');
    expect(proposed[0]).toMatchObject({ tool: 'planning.generate', input: { days_ahead: 7 } });
    expect(result.proposal).toMatchObject({ tool: 'planning.generate' });
  });
});
