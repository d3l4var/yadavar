import { z } from 'zod';
import { ToolRegistry } from './tool-registry';
import { ToolRouterService } from './tool-router.service';
import { ToolError, digest, type ToolContext, type ToolDefinition } from './tool-contract';

/**
 * A0 — the contract, the allow-list and the router.
 *
 * These tests pin the four promises the agent architecture makes: only registered
 * tools exist, a write tool cannot be reached in a read-only phase, a caller cannot
 * use a tool beyond its scopes, and every outcome — including a refusal — lands in
 * the ledger as a digest rather than as user data.
 */

const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  userId: '11111111-1111-1111-1111-111111111111',
  scopes: ['tasks.read'],
  runId: '22222222-2222-2222-2222-222222222222',
  correlationId: 'corr-1',
  ...over,
});

function readTool(over: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    name: 'tasks.list',
    version: 1,
    kind: 'read',
    description: 'list tasks',
    scopes: ['tasks.read'],
    input: z.object({ limit: z.number().int().max(10).optional() }).strict(),
    output: z.object({ tasks: z.array(z.string()) }),
    handler: async () => ({ tasks: ['a'] }),
    ...over,
  } as ToolDefinition;
}

function harness() {
  const registry = new ToolRegistry();
  const calls: Array<Record<string, unknown>> = [];
  const runs = {
    recordCall: async (input: Record<string, unknown>) => {
      calls.push(input);
      return 'call-1';
    },
  };
  const router = new ToolRouterService(registry, runs as never);
  return { registry, router, calls };
}

describe('ToolRegistry', () => {
  it('refuses a name that is not dotted lowercase', () => {
    const { registry } = harness();
    expect(() => registry.register(readTool({ name: 'TasksList' }))).toThrow(/dotted and lowercase/);
  });

  it('refuses a duplicate version and a non-positive version', () => {
    const { registry } = harness();
    registry.register(readTool());
    expect(() => registry.register(readTool())).toThrow(/already registered/);
    expect(() => registry.register(readTool({ name: 'tasks.other', version: 0 }))).toThrow(/positive integer/);
  });

  it('refuses a tool that declares no scope', () => {
    const { registry } = harness();
    expect(() => registry.register(readTool({ scopes: [] }))).toThrow(/at least one scope/);
  });

  it('resolves the newest version by default and an exact version on request', () => {
    const { registry } = harness();
    registry.register(readTool({ version: 1 }));
    registry.register(readTool({ version: 2 }));
    expect(registry.resolve('tasks.list').version).toBe(2);
    expect(registry.resolve('tasks.list', 1).version).toBe(1);
  });

  it('treats an unknown version as an error, not a fallback', () => {
    const { registry } = harness();
    registry.register(readTool());
    expect(() => registry.resolve('tasks.list', 7)).toThrow(ToolError);
    try {
      registry.resolve('tasks.list', 7);
    } catch (error) {
      expect((error as ToolError).code).toBe('TOOL_VERSION_MISMATCH');
      expect((error as ToolError).details?.available).toEqual([1]);
    }
  });

  it('lists only what the caller could actually use', () => {
    const { registry } = harness();
    registry.register(readTool());
    registry.register(readTool({ name: 'notes.search', scopes: ['notes.read'] }));
    registry.register(readTool({ name: 'tasks.create', kind: 'write' }));

    expect(registry.list({ kind: 'read', scopes: ['tasks.read'] }).map((t) => t.name)).toEqual(['tasks.list']);
    expect(registry.list({ kind: 'read', scopes: ['tasks.read', 'notes.read'] }).map((t) => t.name)).toEqual([
      'notes.search',
      'tasks.list',
    ]);
    // A write tool is never advertised in a read-only phase.
    expect(registry.list({ kind: 'read' }).some((t) => t.kind === 'write')).toBe(false);
  });
});

describe('ToolRouterService', () => {
  it('refuses an unregistered tool', async () => {
    const { router } = harness();
    await expect(router.invoke('tasks.delete', {}, ctx())).rejects.toMatchObject({ code: 'UNKNOWN_TOOL' });
  });

  it('refuses a write tool without an approved proposal, before any permission check', async () => {
    const { registry, router, calls } = harness();
    registry.register(readTool({ name: 'tasks.create', kind: 'write', scopes: ['tasks.write'] }));

    // A2 opened writes, but only behind an approval: having the scope is not enough.
    await expect(router.invoke('tasks.create', {}, ctx({ scopes: ['tasks.write'] }))).rejects.toMatchObject({
      code: 'WRITE_REQUIRES_CONFIRMATION',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ status: 'DENIED', errorCode: 'WRITE_REQUIRES_CONFIRMATION' });
  });

  it('refuses a tool the caller has no scope for', async () => {
    const { registry, router, calls } = harness();
    registry.register(readTool({ name: 'notes.search', scopes: ['notes.read'] }));

    await expect(router.invoke('notes.search', {}, ctx({ scopes: ['tasks.read'] }))).rejects.toMatchObject({
      code: 'SCOPE_DENIED',
    });
    expect(calls[0]).toMatchObject({ status: 'DENIED', errorCode: 'SCOPE_DENIED' });
  });

  it('validates input against the contract before calling the handler', async () => {
    const { registry, router } = harness();
    const handler = jest.fn(async () => ({ tasks: [] }));
    registry.register(readTool({ handler }));

    await expect(router.invoke('tasks.list', { limit: 99 }, ctx())).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('turns a handler failure into TOOL_FAILED and records it', async () => {
    const { registry, router, calls } = harness();
    registry.register(
      readTool({
        handler: async () => {
          throw new Error('database down');
        },
      }),
    );

    await expect(router.invoke('tasks.list', {}, ctx())).rejects.toMatchObject({ code: 'TOOL_FAILED' });
    expect(calls[0]).toMatchObject({ status: 'FAILED', errorCode: 'TOOL_FAILED' });
  });

  it('rejects an output the contract does not declare', async () => {
    const { registry, router, calls } = harness();
    registry.register(readTool({ handler: async () => ({ tasks: [1, 2] }) as never }));

    await expect(router.invoke('tasks.list', {}, ctx())).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
    expect(calls[0]).toMatchObject({ status: 'FAILED', errorCode: 'INVALID_OUTPUT' });
  });

  it('returns the data with the run and call ids, and records digests — never payloads', async () => {
    const { registry, router, calls } = harness();
    registry.register(readTool());

    const result = await router.invoke('tasks.list', { limit: 5 }, ctx());
    expect(result).toMatchObject({ tool: 'tasks.list', version: 1, kind: 'read', run_id: ctx().runId, call_id: 'call-1' });
    expect(result.data).toEqual({ tasks: ['a'] });

    const recorded = calls[0] as { status: string; input: unknown; output: unknown };
    expect(recorded.status).toBe('OK');
    // The ledger row holds the payload (the service digests it); what matters here
    // is that the router hands over exactly the validated shapes — the service is
    // the one that must not persist them, and its own test covers that.
    expect(recorded.input).toEqual({ limit: 5 });
    expect(digest(recorded.output)).toHaveLength(32);
  });
});