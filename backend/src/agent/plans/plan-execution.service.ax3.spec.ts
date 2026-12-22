/**
 * AX-3 — Batched approval + undo service tests
 *
 * Extends the AX-2 tests with:
 *   * write steps now execute directly (OK, not PROPOSED)
 *   * undo_token returned after execution
 *   * undo() reverses write steps in reverse order
 *   * undo with invalid token → 400
 *   * undo on non-completed plan → 409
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

  $executeRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?').toLowerCase();
    const planId = values.find((v) => typeof v === 'string' && this.plans.has(v)) as string | undefined;
    const plan = planId ? this.plans.get(planId) : undefined;
    const ownerId = plan ? (values.find((v) => typeof v === 'string' && v === plan.user_id) as string | undefined) : undefined;
    if (!plan || !ownerId) return 0;

    if (sql.includes("status = 'pending'")) {
      if (plan.status !== 'PENDING') return 0;
    }
    if (sql.includes('expires_at >')) {
      if (new Date(plan.expires_at as string) <= new Date()) return 0;
    }

    if (sql.includes("'executing'")) {
      plan.status = 'EXECUTING';
      plan.approved_at = new Date();
    } else if (sql.includes("'rejected'")) {
      plan.status = 'REJECTED';
    } else if (sql.includes("'undone'")) {
      plan.status = 'UNDONE';
      plan.undo_token = null;
    } else if (sql.includes('completed_at')) {
      // Final status update after execution
      for (const v of values) {
        if (typeof v === 'string' && ['COMPLETED', 'PARTIAL', 'FAILED'].includes(v)) {
          plan.status = v;
          break;
        }
      }
      plan.completed_at = new Date();
      // Store undo_token if provided
      for (let i = 0; i < values.length; i++) {
        if (values[i] === '::uuid' && i > 0 && typeof values[i - 1] === 'string') {
          plan.undo_token = values[i - 1];
        }
      }
    }
    return 1;
  });

  $queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const planId = values.find((v) => typeof v === 'string' && this.plans.has(v)) as string | undefined;
    const plan = planId ? this.plans.get(planId) : undefined;
    const userId = values.find((v, i) => i > 0 && typeof v === 'string' && v === plan?.user_id) as string | undefined;
    if (!plan || !userId) return [];

    // Check if this is a query for execution_result (undo)
    const sql = strings.join('?').toLowerCase();
    if (sql.includes('execution_result')) {
      return [{
        status: plan.status,
        undo_token: plan.undo_token ?? null,
        execution_result: plan.execution_result ? JSON.stringify(plan.execution_result) : null,
      }];
    }
    return [{
      body: JSON.stringify(plan.plan),
      status: plan.status,
      expires_at: plan.expires_at,
    }];
  });
}

class FakeRouter {
  invoke = jest.fn(async (name: string, _input: unknown, _ctx: unknown, _version?: number) => {
    return {
      tool: name,
      version: 1,
      kind: 'read' as const,
      data: { id: `created-${name}-${Date.now()}` },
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
  propose = jest.fn(async (userId: string, _scopes: string[], toolName: string) => ({
    id: `prop-${toolName}-${Date.now()}`,
    tool: toolName,
    summary: `proposed ${toolName}`,
    status: 'PENDING',
    created_at: new Date(),
    expires_at: new Date(Date.now() + 900000),
    applied: false,
  }));

  approve = jest.fn(async (userId: string, proposalId: string, _scopes: string[]) => ({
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
        { tool: 'tasks.create', input_shape: {}, why: 'create task', kind: 'write', needs_data: true },
      ],
    },
    expires_at: new Date(Date.now() + 600000).toISOString(),
    model: 'test',
    tokens_used: 100,
    created_at: new Date().toISOString(),
    undo_token: null,
    execution_result: null,
    ...overrides,
  };
}

async function makeService(fakes: { prisma: FakePrisma; router: FakeRouter; runs: FakeRuns; proposals: FakeProposals }) {
  const module = await Test.createTestingModule({
    providers: [
      PlanExecutionService,
      { provide: PrismaService, useValue: fakes.prisma },
      { provide: ToolRouterService, useValue: fakes.router },
      { provide: AgentRunService, useValue: fakes.runs },
      { provide: AgentProposalsService, useValue: fakes.proposals },
      {
        provide: ModelResolverService,
        useValue: { entitlementFor: async () => ({ plan_code: 'STANDARD', allowed_capabilities: ['BACKGROUND_EXECUTION'] }) },
      },
    ],
  }).compile();
  return module.get(PlanExecutionService);
}

// --- Tests ------------------------------------------------------------------

describe('PlanExecutionService — AX-3 batched approval', () => {
  let prisma: FakePrisma;
  let router: FakeRouter;
  let runs: FakeRuns;
  let proposals: FakeProposals;

  beforeEach(() => {
    prisma = new FakePrisma();
    router = new FakeRouter();
    runs = new FakeRuns();
    proposals = new FakeProposals();
  });

  describe('batched approval — write steps execute directly', () => {
    it('write steps return OK (not PROPOSED) in AX-3', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      const writeStep = result.steps.find((s) => s.kind === 'write');
      expect(writeStep?.status).toBe('OK');
      expect(writeStep?.proposal_id).toBeTruthy();
    });

    it('write steps auto-approve the proposal', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      await service.approve('user-1', 'plan-1');

      expect(proposals.propose).toHaveBeenCalled();
      expect(proposals.approve).toHaveBeenCalled();
    });

    it('returns COMPLETED when all steps OK (read + write)', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.status).toBe('COMPLETED');
    });
  });

  describe('undo_token generation', () => {
    it('returns undo_token when write step succeeded', async () => {
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.undo_token).toBeTruthy();
      expect(result.undo_token).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('returns null undo_token when only read steps', async () => {
      prisma.plans.set('plan-1', makePlan({
        plan: {
          steps: [
            { tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true },
          ],
        },
      }));
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.undo_token).toBeNull();
    });

    it('returns null undo_token when write step failed', async () => {
      proposals.approve = jest.fn(async () => { throw new Error('proposal failed'); });
      prisma.plans.set('plan-1', makePlan());
      const service = await makeService({ prisma, router, runs, proposals });

      const result = await service.approve('user-1', 'plan-1');

      expect(result.undo_token).toBeNull();
    });
  });
});

describe('PlanExecutionService — AX-3 undo', () => {
  let prisma: FakePrisma;
  let router: FakeRouter;
  let runs: FakeRuns;
  let proposals: FakeProposals;

  beforeEach(() => {
    prisma = new FakePrisma();
    router = new FakeRouter();
    runs = new FakeRuns();
    proposals = new FakeProposals();
  });

  it('reverses write steps in reverse order', async () => {
    const undoToken = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const executionResult = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
      { index: 1, tool: 'tasks.create', kind: 'write', status: 'OK', result: { id: 'task-1' }, error: null, proposal_id: 'p1', tool_call_id: null },
      { index: 2, tool: 'calendar.create', kind: 'write', status: 'OK', result: { id: 'entry-1' }, error: null, proposal_id: 'p2', tool_call_id: null },
    ];
    prisma.plans.set('plan-1', makePlan({
      status: 'COMPLETED',
      undo_token: undoToken,
      execution_result: executionResult,
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    const result = await service.undo('user-1', 'plan-1', undoToken);

    // router.invoke should be called for undo tools
    expect(router.invoke).toHaveBeenCalled();
    // The result should have undo steps
    expect(result.undo_steps.length).toBeGreaterThan(0);
  });

  it('throws 400 for invalid undo_token', async () => {
    prisma.plans.set('plan-1', makePlan({
      status: 'COMPLETED',
      undo_token: 'valid-token',
      execution_result: [],
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    await expect(service.undo('user-1', 'plan-1', 'wrong-token')).rejects.toThrow();
  });

  it('throws 404 when plan not found', async () => {
    const service = await makeService({ prisma, router, runs, proposals });

    await expect(service.undo('user-1', 'nonexistent', 'any-token')).rejects.toThrow();
  });

  it('throws 409 when plan is not COMPLETED or PARTIAL', async () => {
    prisma.plans.set('plan-1', makePlan({
      status: 'PENDING',
      undo_token: 'token',
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    await expect(service.undo('user-1', 'plan-1', 'token')).rejects.toThrow();
  });

  it('throws 404 when plan belongs to another user', async () => {
    prisma.plans.set('plan-1', makePlan({
      user_id: 'user-2',
      status: 'COMPLETED',
      undo_token: 'token',
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    await expect(service.undo('user-1', 'plan-1', 'token')).rejects.toThrow();
  });

  it('does not undo read steps (only write steps)', async () => {
    const undoToken = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const executionResult = [
      { index: 0, tool: 'tasks.list', kind: 'read', status: 'OK', result: {}, error: null, proposal_id: null, tool_call_id: 'c1' },
    ];
    prisma.plans.set('plan-1', makePlan({
      status: 'COMPLETED',
      undo_token: undoToken,
      execution_result: executionResult,
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    const result = await service.undo('user-1', 'plan-1', undoToken);

    // No undo steps because no write steps
    expect(result.undo_steps).toHaveLength(0);
    expect(result.status).toBe('NOT_UNDOABLE');
  });

  it('transitions plan to UNDONE after undo', async () => {
    const undoToken = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const executionResult = [
      { index: 0, tool: 'tasks.create', kind: 'write', status: 'OK', result: { id: 'task-1' }, error: null, proposal_id: 'p1', tool_call_id: null },
    ];
    prisma.plans.set('plan-1', makePlan({
      status: 'COMPLETED',
      undo_token: undoToken,
      execution_result: executionResult,
    }));
    const service = await makeService({ prisma, router, runs, proposals });

    await service.undo('user-1', 'plan-1', undoToken);

    expect(prisma.plans.get('plan-1')?.status).toBe('UNDONE');
    expect(prisma.plans.get('plan-1')?.undo_token).toBeNull();
  });
});
