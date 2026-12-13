import { z } from 'zod';
import { ToolRegistry } from './tool-registry';
import { ToolRouterService } from './tool-router.service';
import { AgentProposalsService, isExpired, PROPOSAL_TTL_MINUTES } from './agent-proposals.service';
import type { ToolContext, ToolDefinition } from './tool-contract';

/**
 * A2 — a write happens because a human approved a proposal, not because a tool was
 * called. These tests pin the three ways that can go wrong: the router running a
 * write without an approval, an approval applying twice, and an expired proposal
 * being revived by a slow click.
 */

const ctx = (): ToolContext => ({
  userId: '11111111-1111-1111-1111-111111111111',
  scopes: ['tasks.read', 'tasks.write'],
  runId: '22222222-2222-2222-2222-222222222222',
  correlationId: 'corr-2',
});

const writeTool = (handler = jest.fn(async () => ({ id: 't1' }))): ToolDefinition =>
  ({
    name: 'tasks.create',
    version: 1,
    kind: 'write',
    description: 'create',
    scopes: ['tasks.write'],
    input: z.object({ title: z.string().min(1) }).strict(),
    output: z.object({ id: z.string() }),
    handler,
  }) as unknown as ToolDefinition;

function routerHarness(tool: ToolDefinition = writeTool()) {
  const registry = new ToolRegistry();
  registry.register(tool);
  const calls: Array<Record<string, unknown>> = [];
  const runs = { recordCall: async (input: Record<string, unknown>) => (calls.push(input), 'call-1') };
  return { registry, router: new ToolRouterService(registry, runs as never), calls };
}

describe('router: writes need an approved proposal', () => {
  it('refuses a write tool with no authorization, and records the refusal', async () => {
    const { router, calls } = routerHarness();
    await expect(router.invoke('tasks.create', { title: 'x' }, ctx())).rejects.toMatchObject({
      code: 'WRITE_REQUIRES_CONFIRMATION',
    });
    expect(calls[0]).toMatchObject({ status: 'DENIED', errorCode: 'WRITE_REQUIRES_CONFIRMATION' });
  });

  it('runs the same tool when a proposal id authorizes it', async () => {
    const handler = jest.fn(async () => ({ id: 't1' }));
    const { router } = routerHarness(writeTool(handler));
    const result = await router.invoke('tasks.create', { title: 'x' }, ctx(), 1, { proposal_id: 'p1' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({ id: 't1' });
  });

  it('still validates the input of an authorized write', async () => {
    const handler = jest.fn(async () => ({ id: 't1' }));
    const { router } = routerHarness(writeTool(handler));
    await expect(router.invoke('tasks.create', { title: '' }, ctx(), 1, { proposal_id: 'p1' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('isExpired', () => {
  it('is true at the deadline, not only after it', () => {
    const expires = new Date('2026-12-13T10:00:00.000Z');
    expect(isExpired(expires, new Date('2026-12-13T09:59:59.999Z'))).toBe(false);
    expect(isExpired(expires, new Date('2026-12-13T10:00:00.000Z'))).toBe(true);
  });
});

describe('AgentProposalsService', () => {
  const user = '11111111-1111-1111-1111-111111111111';
  const scopes = ['tasks.read', 'tasks.write'];

  function harness(row?: Record<string, unknown> | null) {
    const created: Array<Record<string, unknown>> = [];
    const updated: Array<Record<string, unknown>> = [];
    const claimCount = { value: 1 };
    const prisma = {
      agent_proposals: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return { id: 'p1', tool_name: data.tool_name, summary: data.summary, status: 'PENDING', created_at: new Date(), expires_at: data.expires_at };
        },
        findFirst: async () => row ?? null,
        updateMany: async ({ data }: { data: Record<string, unknown> }) => {
          updated.push(data);
          return { count: claimCount.value };
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          updated.push(data);
          return {};
        },
        findMany: async () => [],
      },
    };
    const registry = new ToolRegistry();
    registry.register(writeTool());
    registry.register({
      ...writeTool(),
      name: 'tasks.list',
      kind: 'read',
      scopes: ['tasks.read'],
    } as unknown as ToolDefinition);
    const calls: Array<Record<string, unknown>> = [];
    const runs = {
      recordCall: async (input: Record<string, unknown>) => (calls.push(input), 'call-1'),
      begin: async () => ctx(),
      finish: async () => undefined,
    };
    const router = new ToolRouterService(registry, runs as never);
    const service = new AgentProposalsService(prisma as never, registry, router, runs as never);
    return { service, created, updated, claimCount, calls };
  }

  it('refuses to propose a read tool — it needs no confirmation', async () => {
    const { service } = harness();
    await expect(service.propose(user, scopes, 'tasks.list', {})).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('refuses an unknown tool', async () => {
    const { service } = harness();
    await expect(service.propose(user, scopes, 'tasks.delete', {})).rejects.toMatchObject({ code: 'UNKNOWN_TOOL' });
  });

  it('refuses a proposal the caller has no scope for', async () => {
    const { service } = harness();
    await expect(service.propose(user, ['tasks.read'], 'tasks.create', { title: 'x' })).rejects.toMatchObject({
      code: 'SCOPE_DENIED',
    });
  });

  it('stores the intent with a deadline and says nothing was applied', async () => {
    const { service, created } = harness();
    const result = await service.propose(user, scopes, 'tasks.create', { title: 'گزارش' });
    expect(result.applied).toBe(false);
    expect(result.status).toBe('PENDING');
    const ttl = new Date(result.expires_at).getTime() - new Date(result.created_at).getTime();
    expect(Math.round(ttl / 60_000)).toBe(PROPOSAL_TTL_MINUTES);
    expect(created[0]).toMatchObject({ tool_name: 'tasks.create', input: { title: 'گزارش' } });
  });

  it('404s an approval of someone else’s proposal', async () => {
    const { service } = harness(null);
    await expect(service.approve(user, 'p1', scopes)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses to approve twice', async () => {
    const { service } = harness({ id: 'p1', user_id: user, status: 'APPROVED', tool_name: 'tasks.create', tool_version: 1, input: { title: 'x' }, expires_at: new Date(Date.now() + 60_000) });
    await expect(service.approve(user, 'p1', scopes)).rejects.toMatchObject({ status: 409 });
  });

  it('expires a stale proposal instead of applying it', async () => {
    const { service, updated } = harness({
      id: 'p1',
      user_id: user,
      status: 'PENDING',
      tool_name: 'tasks.create',
      tool_version: 1,
      input: { title: 'x' },
      expires_at: new Date(Date.now() - 1000),
    });
    await expect(service.approve(user, 'p1', scopes)).rejects.toMatchObject({ status: 409 });
    expect(updated[0]).toMatchObject({ status: 'EXPIRED' });
  });

  it('loses the race gracefully when the claim affects no row', async () => {
    const { service, claimCount } = harness({
      id: 'p1',
      user_id: user,
      status: 'PENDING',
      tool_name: 'tasks.create',
      tool_version: 1,
      input: { title: 'x' },
      expires_at: new Date(Date.now() + 60_000),
    });
    claimCount.value = 0;
    await expect(service.approve(user, 'p1', scopes)).rejects.toMatchObject({ status: 409 });
  });

  it('applies an approved proposal through the router, with the proposal as authorization', async () => {
    const { service, calls } = harness({
      id: 'p1',
      user_id: user,
      status: 'PENDING',
      tool_name: 'tasks.create',
      tool_version: 1,
      input: { title: 'x' },
      expires_at: new Date(Date.now() + 60_000),
    });
    const result = await service.approve(user, 'p1', scopes);
    expect(result).toMatchObject({ applied: true, status: 'APPROVED' });
    expect(calls[0]).toMatchObject({ status: 'OK', tool: expect.objectContaining({ name: 'tasks.create' }) });
  });

  it('rejects a proposal without applying it', async () => {
    const { service, updated, calls } = harness();
    const result = await service.reject(user, 'p1');
    expect(result).toMatchObject({ status: 'REJECTED', applied: false });
    expect(updated[0]).toMatchObject({ status: 'REJECTED' });
    expect(calls).toHaveLength(0);
  });
});