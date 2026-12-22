/**
 * AX-2 — plan-execution.service tests
 *
 * Tests the approve/reject/execute flow with fakes. Verifies:
 *   * atomic claim (PENDING → EXECUTING)
 *   * read steps invoke immediately
 *   * write steps are batched (proposal + auto-approve) under the AX-3 service
 *   * failed steps don't abort the whole plan
 *   * expired plans cannot be approved
 *   * owner scoping (other user's plan → 404)
 *   * step selection (all vs subset)
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { PlanExecutionService } from './plan-execution.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ToolRouterService } from '../tool-router.service';
import { AgentRunService } from '../agent-run.service';
import { AgentProposalsService } from '../agent-proposals.service';
import { ModelResolverService } from '../../ai/registry/resolver.service';

// --- Fakes ------------------------------------------------------------------

class FakePrisma {
  public plans = new Map<string, Record<string, unknown>>();
  public updates: { table: string; where: Record<string, unknown>; data: Record<string, unknown> }[] = [];

  $executeRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    // Detect UPDATE by the SQL text — tagged templates give us the raw fragments.
    const sql = strings.join('?').toLowerCase();
    if (sql.includes('update agent_plans')) {
      // Owner-scoped lookup: the planId value must be a known plan key and
      // the userId value must match that plan's owner — mirrors the real
      // WHERE id = ? AND user_id = ? clause.
      const planId = values.find((v) => typeof v === 'string' && this.plans.has(v)) as string | undefined;
      const plan = planId ? this.plans.get(planId) : undefined;
      const ownerId = plan ? (values.find((v) => typeof v === 'string' && v === plan.user_id) as string | undefined) : undefined;
      if (!plan || !ownerId) return 0;

      // Check the conditions in the SQL: status window AND expires_at > now
      if (sql.includes("status in ('pending', 'scheduled')")) {
        if (plan.status !== 'PENDING' && plan.status !== 'SCHEDULED') return 0;
      } else if (sql.includes("status = 'pending'")) {
        if (plan.status !== 'PENDING') return 0;
      }
      if (sql.includes('expires_at >')) {
        if (new Date(plan.expires_at as string) <= new Date()) return 0;
      }

      // Apply the update
      if (sql.includes("'scheduled'") && sql.includes('scheduled_for')) {
        plan.status = 'SCHEDULED';
        strings.forEach((chunk, index) => {
          const low = chunk.toLowerCase();
          if (low.includes('scheduled_for =')) plan.scheduled_for = values[index];
          if (low.includes('expires_at = greatest')) plan.expires_at = (values[index] as Date).toISOString();
        });
      } else if (sql.includes('execution_result') && !sql.includes("'executing'")) {
        // The post-execution status update passes the status as a parameter.
        const settled = values.find((v) => typeof v === 'string' && ['COMPLETED', 'PARTIAL', 'FAILED'].includes(v));
        if (typeof settled === 'string') plan.status = settled;
        plan.completed_at = new Date();
      } else if (sql.includes("'executing'")) {
        plan.status = 'EXECUTING';
        plan.approved_at = new Date();
      } else if (sql.includes("'rejected'")) {
        plan.status = 'REJECTED';
        plan.approved_at = new Date();
      } else if (sql.includes("'completed'") || sql.includes("'partial'") || sql.includes("'failed'")) {
        // Status is a value in the SQL — find it
        for (const v of values) {
          if (typeof v === 'string' && ['COMPLETED', 'PARTIAL', 'FAILED'].includes(v)) {
            plan.status = v;
            break;
          }
        }
        plan.completed_at = new Date();
      }
      return 1;
    }
    return 1;
  });

  $queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const allSql = strings.join('?').toLowerCase();
    // A5 tick — SCHEDULED plans whose scheduled_for <= now
    if (allSql.includes('from agent_plans') && allSql.includes("status = 'scheduled'")) {
      const now = values.find((v) => v instanceof Date) as Date | undefined;
      if (!now) return [];
      return [...this.plans.values()]
        .filter(
          (plan) =>
            plan.status === 'SCHEDULED' &&
            plan.scheduled_for instanceof Date &&
            (plan.scheduled_for as Date) <= now &&
            new Date(plan.expires_at as string) > now,
        )
        .map((plan) => ({ id: plan.id, user_id: plan.user_id }));
    }
    // SELECT plan, status, expires_at WHERE id = ? AND user_id = ?
    const planId = values.find((v) => typeof v === 'string' && this.plans.has(v)) as string | undefined;
    const plan = planId ? this.plans.get(planId) : undefined;
    const userId = values.find((v, i) => i > 0 && typeof v === 'string' && v === plan?.user_id) as string | undefined;
    if (!plan || !userId) return [];
    return [{
      body: JSON.stringify(plan.plan),
      status: plan.status,
      expires_at: plan.expires_at,
    }];
  });
}

class FakeRouter {
  invoke: jest.Mock = jest.fn(async (name: string, _input: unknown, _ctx: unknown, _version?: number) => {
    return {
      tool: name,
      version: 1,
      kind: 'read' as const,
      data: { ok: true },
      duration_ms: 5,
      run_id: 'run-1',
      call_id: `call-${name}`,
    };
  });
}

class FakeRuns {
  begin = jest.fn(async (userId: string, scopes: string[]) => ({
    userId, scopes, runId: 'run-1', correlationId: 'corr-1',
  }));
  finish = jest.fn(async (_runId: string, _status: string) => {});
}

class FakeProposals {
  propose = jest.fn(async (userId: string, _scopes: string[], toolName: string, _input: unknown) => ({
    id: `prop-${toolName}-${Date.now()}`,
    tool: toolName,
    summary: `proposed ${toolName}`,
    status: 'PENDING',
    created_at: new Date(),
    expires_at: new Date(Date.now() + 900000),
    applied: false,
  }));

  approve = jest.fn(async (_userId: string, proposalId: string, _scopes: string[]) => ({
    id: proposalId,
    status: 'APPROVED',
    applied: true,
    result: { id: `created-resource-${Date.now()}` },
    run_id: 'run-1',
  }));
}

// --- Setup ------------------------------------------------------------------

function makePlan(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'plan-1',
    user_id: 'user-1',
    conversation_id: 'conv-1',
    intent: 'MULTI_STEP_PLAN',
    status: 'PENDING',
    plan: {
      steps: [
        { tool: 'tasks.list', input_shape: {}, why: 'list tasks', kind: 'read', needs_data: true },
        { tool: 'calendar.create', input_shape: {}, why: 'create block', kind: 'write', needs_data: true },
      ],
    },
    expires_at: new Date(Date.now() + 600000).toISOString(), // 10 min from now
    model: 'test',
    tokens_used: 100,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

class FakeResolver {
  public capabilities: string[] = ['BACKGROUND_EXECUTION'];
  public planCode = 'STANDARD';
  entitlementFor = jest.fn(async () => ({
    plan_code: this.planCode,
    funding_source: 'SUBSCRIPTION',
    allows_external: true,
    allowed_capabilities: this.capabilities,
    daily_call_quota: null,
    monthly_token_quota: null,
    calls_today: 0,
    tokens_this_month: 0,
  }));
}

async function makeService(fakes: {
  prisma: FakePrisma;
  router: FakeRouter;
  runs: FakeRuns;
  proposals: FakeProposals;
  resolver?: FakeResolver;
}) {
  const module = await Test.createTestingModule({
    providers: [
      PlanExecutionService,
      { provide: PrismaService, useValue: fakes.prisma },
      { provide: ToolRouterService, useValue: fakes.router },
      { provide: AgentRunService, useValue: fakes.runs },
      { provide: AgentProposalsService, useValue: fakes.proposals },
      { provide: ModelResolverService, useValue: fakes.resolver ?? new FakeResolver() },
    ],
  }).compile();
  return module.get(PlanExecutionService);
}

// --- Tests ------------------------------------------------------------------

describe('PlanExecutionService', () => {
  let prisma: FakePrisma;
  let router: FakeRouter;
  let runs: FakeRuns;
  let proposals: FakeProposals;
  let resolver: FakeResolver;

  beforeEach(() => {
    prisma = new FakePrisma();
    router = new FakeRouter();
    runs = new FakeRuns();
    proposals = new FakeProposals();
    resolver = new FakeResolver();
  });

  // --- approve: happy path ---------------------------------------------------

  describe('approve — happy path', () => {
    it('executes read steps immediately via the router', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      const readStep = result.steps.find((s) => s.kind === 'read');
      expect(readStep?.status).toBe('OK');
      expect(router.invoke).toHaveBeenCalledWith('tasks.list', {}, expect.any(Object), undefined);
    });

    it('passes step.input to the tool instead of an empty object', async () => {
      const plan = makePlan();
      (plan.plan as { steps: unknown[] }).steps = [
        { tool: 'tasks.list', input_shape: { query: 'string' }, input: { query: 'خرید' }, why: 'list', kind: 'read', needs_data: true },
        { tool: 'tasks.create', input_shape: { title: 'string' }, input: { title: 'خرید نان' }, why: 'create', kind: 'write', needs_data: true },
      ];
      prisma.plans.set('plan-1', plan);
      const service = await makeService({ prisma, router, runs, proposals });

      await service.approve('user-1', 'plan-1');

      expect(router.invoke).toHaveBeenCalledWith('tasks.list', { query: 'خرید' }, expect.any(Object), undefined);
      expect(proposals.propose).toHaveBeenCalledWith('user-1', expect.any(Array), 'tasks.create', { title: 'خرید نان' }, undefined);
    });

    it('batch-approves write steps (proposal created + auto-approved)', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      const writeStep = result.steps.find((s) => s.kind === 'write');
      expect(writeStep?.status).toBe('OK');
      expect(writeStep?.proposal_id).toBeTruthy();
      expect(proposals.propose).toHaveBeenCalled();
      expect(proposals.approve).toHaveBeenCalled();
    });

    it('returns COMPLETED when read and batched write both OK', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.status).toBe('COMPLETED');
    });

    it('returns COMPLETED when all steps are read (all OK)', async () => {
      prisma.plans.set('plan-1', makePlan({
        plan: {
          steps: [
            { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true },
            { tool: 'notes.search', input_shape: {}, why: 'y', kind: 'read', needs_data: true },
          ],
        },
      }));
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.status).toBe('COMPLETED');
      expect(result.steps).toHaveLength(2);
      expect(result.steps.every((s) => s.status === 'OK')).toBe(true);
    });

    it('continues executing after a failed step', async () => {
      router.invoke = jest.fn(async (name: string) => {
        if (name === 'tasks.list') throw new Error('tool broken');
        return { tool: name, version: 1, kind: 'read', data: {}, duration_ms: 1, run_id: 'r', call_id: 'c' };
      });
      prisma.plans.set('plan-1', makePlan({
        plan: {
          steps: [
            { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true },
            { tool: 'notes.search', input_shape: {}, why: 'y', kind: 'read', needs_data: true },
          ],
        },
      }));
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.status).toBe('PARTIAL');
      expect(result.steps[0].status).toBe('FAILED');
      expect(result.steps[0].error).toContain('tool broken');
      expect(result.steps[1].status).toBe('OK');
    });
  });

  // --- approve: step selection -----------------------------------------------

  describe('approve — step selection', () => {
    it('executes only selected steps when step_indices given', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1', [0]);

      expect(result.steps).toHaveLength(1);
      expect(result.steps[0].index).toBe(0);
      expect(router.invoke).toHaveBeenCalledTimes(1);
      expect(proposals.propose).not.toHaveBeenCalled();
    });

    it('rejects empty step_indices', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.approve('user-1', 'plan-1', [])).rejects.toThrow();
    });

    it('rejects out-of-range step_indices', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.approve('user-1', 'plan-1', [99])).rejects.toThrow();
    });
  });

  // --- approve: state transitions --------------------------------------------

  describe('approve — state transitions', () => {
    it('throws 404 when plan does not exist', async () => {
      const service = await makeService({ prisma, router, runs, proposals });
      await expect(service.approve('user-1', 'nonexistent')).rejects.toThrow();
    });

    it('throws conflict when plan is already APPROVED', async () => {
      prisma.plans.set('plan-1', makePlan({ status: 'COMPLETED' }));
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.approve('user-1', 'plan-1')).rejects.toThrow();
    });

    it('throws conflict when plan is EXPIRED', async () => {
      prisma.plans.set('plan-1', makePlan({
        status: 'PENDING',
        expires_at: new Date(Date.now() - 60000).toISOString(), // expired 1 min ago
      }));
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.approve('user-1', 'plan-1')).rejects.toThrow();
    });

    it('throws 404 when plan belongs to another user', async () => {
      prisma.plans.set('plan-1', makePlan({ user_id: 'user-2' }));
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.approve('user-1', 'plan-1')).rejects.toThrow();
    });
  });

  // --- reject ----------------------------------------------------------------

  describe('reject', () => {
    it('transitions PENDING → REJECTED', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.reject('user-1', 'plan-1');

      expect(result.status).toBe('REJECTED');
      expect(prisma.plans.get('plan-1')?.status).toBe('REJECTED');
    });

    it('does not invoke any tools', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      await service.reject('user-1', 'plan-1');

      expect(router.invoke).not.toHaveBeenCalled();
      expect(proposals.propose).not.toHaveBeenCalled();
    });

    it('throws conflict when plan is already REJECTED', async () => {
      prisma.plans.set('plan-1', makePlan({ status: 'REJECTED' }));
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.reject('user-1', 'plan-1')).rejects.toThrow();
    });

    it('throws 404 when plan belongs to another user', async () => {
      prisma.plans.set('plan-1', makePlan({ user_id: 'user-2' }));
      const service = await makeService({ prisma, router, runs, proposals });

      await expect(service.reject('user-1', 'plan-1')).rejects.toThrow();
    });
  });

  // --- final answer ----------------------------------------------------------

  describe('final answer', () => {
    it('includes the step count in the answer', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.final_answer).toContain('مرحله');
    });

    it('reports completed steps in the answer', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.final_answer).toContain('انجام شد');
    });
  });

  // --- A5.3/A5.4: scheduled execution ---------------------------------------

  describe('schedule (A5)', () => {
    it('moves a PENDING plan to SCHEDULED with the requested time and a stretched TTL', async () => {
      const plan = makePlan();
      prisma.plans.set('plan-1', plan);
      const service = await makeService({ prisma, router, runs, proposals, resolver });
      const when = new Date(Date.now() + 3_600_000);

      const result = await service.schedule('user-1', 'plan-1', when.toISOString());

      expect(result).toEqual({ id: 'plan-1', status: 'SCHEDULED', scheduled_for: when.toISOString() });
      expect(plan.status).toBe('SCHEDULED');
      expect((plan.scheduled_for as Date).getTime()).toBe(when.getTime());
      expect(new Date(plan.expires_at as string).getTime()).toBeGreaterThan(when.getTime());
    });

    it('refuses a time in the past or more than 30 days ahead', async () => {
      const plan = makePlan();
      prisma.plans.set('plan-1', plan);
      const service = await makeService({ prisma, router, runs, proposals, resolver });

      await expect(service.schedule('user-1', 'plan-1', new Date(Date.now() - 60_000).toISOString())).rejects.toThrow(/future/);
      await expect(
        service.schedule('user-1', 'plan-1', new Date(Date.now() + 31 * 86_400_000).toISOString()),
      ).rejects.toThrow(/30 days/);
      expect(plan.status).toBe('PENDING');
    });

    it('needs the BACKGROUND_EXECUTION capability (403 ENTITLEMENT_REQUIRED)', async () => {
      const plan = makePlan();
      prisma.plans.set('plan-1', plan);
      resolver.capabilities = ['SUMMARY', 'PLANNING'];
      resolver.planCode = 'FREE';
      const service = await makeService({ prisma, router, runs, proposals, resolver });

      await expect(
        service.schedule('user-1', 'plan-1', new Date(Date.now() + 3_600_000).toISOString()),
      ).rejects.toMatchObject({ code: 'ENTITLEMENT_REQUIRED', status: 403 });
      expect(plan.status).toBe('PENDING');
    });
  });

  describe('runDueScheduled (A5 tick)', () => {
    const scheduledPlan = (overrides: Record<string, unknown> = {}) =>
      makePlan({
        status: 'SCHEDULED',
        scheduled_for: new Date(Date.now() - 60_000),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        ...overrides,
      });

    it('executes a due SCHEDULED plan through approve()', async () => {
      const plan = scheduledPlan();
      prisma.plans.set('plan-1', plan);
      const service = await makeService({ prisma, router, runs, proposals, resolver });

      const report = await service.runDueScheduled();

      expect(report).toEqual({ due: 1, executed: 1, skipped: 0, failed: 0 });
      expect(plan.status).toBe('COMPLETED');
    });

    it('skips a due plan when the capability was withdrawn, and leaves it for a later tick', async () => {
      const plan = scheduledPlan();
      prisma.plans.set('plan-1', plan);
      resolver.capabilities = [];
      const service = await makeService({ prisma, router, runs, proposals, resolver });

      const report = await service.runDueScheduled();

      expect(report).toEqual({ due: 1, executed: 0, skipped: 1, failed: 0 });
      expect(plan.status).toBe('SCHEDULED');
    });

    it('ignores a schedule that is not due yet', async () => {
      const plan = scheduledPlan({ scheduled_for: new Date(Date.now() + 3_600_000) });
      prisma.plans.set('plan-1', plan);
      const service = await makeService({ prisma, router, runs, proposals, resolver });

      const report = await service.runDueScheduled();

      expect(report.due).toBe(0);
      expect(plan.status).toBe('SCHEDULED');
    });
  });
});
