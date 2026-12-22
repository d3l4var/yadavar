/**
 * AX-5 — react-executor.service tests
 *
 * Tests the ReAct executor with fakes. Verifies:
 *   * non-conditional questions skip the loop
 *   * conditional questions run the loop
 *   * max 5 iterations enforced
 *   * only read tools are called
 *   * failed tool calls stop the loop
 *   * the local planner picks relevant tools
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ReactExecutorService } from './react-executor.service';
import { ToolRouterService } from '../tool-router.service';
import { AgentRunService } from '../agent-run.service';
import { ToolRegistry } from '../tool-registry';

// --- Fakes ------------------------------------------------------------------

class FakeRouter {
  public calls: string[] = [];
  invoke = jest.fn(async (name: string, _input: unknown, _ctx: unknown, _version?: number) => {
    this.calls.push(name);
    return {
      tool: name,
      version: 1,
      kind: 'read' as const,
      data: { items: [{ id: 'item-1', title: 'test' }] },
      duration_ms: 5,
      run_id: 'run-1',
      call_id: `call-${name}-${this.calls.length}`,
    };
  });
}

class FakeRuns {
  begin = jest.fn(async (userId: string) => ({
    userId, scopes: [], runId: 'run-1', correlationId: 'corr-1',
  }));
  finish = jest.fn(async () => {});
}

function makeRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name: 'tasks.list',
    version: 1,
    kind: 'read' as const,
    description: 'List tasks',
    scopes: ['tasks.read'],
    input: { _tag: 'ZodObject' } as never,
    output: { _tag: 'ZodObject' } as never,
    handler: jest.fn() as never,
  });
  registry.register({
    name: 'notes.search',
    version: 1,
    kind: 'read' as const,
    description: 'Search notes',
    scopes: ['notes.read'],
    input: { _tag: 'ZodObject' } as never,
    output: { _tag: 'ZodObject' } as never,
    handler: jest.fn() as never,
  });
  return registry;
}

async function makeService(fakes: { router: FakeRouter; runs: FakeRuns; registry?: ToolRegistry }) {
  const registry = fakes.registry ?? makeRegistry();
  const module = await Test.createTestingModule({
    providers: [
      ReactExecutorService,
      { provide: ToolRouterService, useValue: fakes.router },
      { provide: AgentRunService, useValue: fakes.runs },
      { provide: ToolRegistry, useValue: registry },
    ],
  }).compile();
  return module.get(ReactExecutorService);
}

// --- Tests ------------------------------------------------------------------

describe('ReactExecutorService', () => {
  let router: FakeRouter;
  let runs: FakeRuns;

  beforeEach(() => {
    router = new FakeRouter();
    runs = new FakeRuns();
  });

  describe('non-conditional questions', () => {
    it('skips the loop for a simple question', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'show me tasks' });

      expect(result.status).toBe('completed');
      expect(result.tool_calls).toBe(0);
      expect(router.invoke).not.toHaveBeenCalled();
    });

    it('returns a hint message for non-conditional questions', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'list tasks and create a block' });

      expect(result.final_answer).toContain('ReAct');
    });
  });

  describe('conditional questions', () => {
    it('runs the loop for a conditional question', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.tool_calls).toBeGreaterThan(0);
      expect(router.invoke).toHaveBeenCalled();
    });

    it('calls read tools only', async () => {
      const service = await makeService({ router, runs });

      await service.execute('user-1', { message: 'if there are tasks, tell me' });

      // All called tools should be read tools (tasks.list, notes.search)
      for (const call of router.calls) {
        expect(call).toMatch(/tasks\.list|notes\.search/);
      }
    });

    it('starts with tasks.list for a task-related question', async () => {
      const service = await makeService({ router, runs });

      await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(router.calls[0]).toBe('tasks.list');
    });

    it('starts with notes.search for a note-related question', async () => {
      const service = await makeService({ router, runs });

      await service.execute('user-1', { message: 'if there are notes about ADHD, tell me' });

      expect(router.calls[0]).toBe('notes.search');
    });

    it('returns a final answer', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.final_answer).toBeTruthy();
      expect(result.final_answer.length).toBeGreaterThan(5);
    });

    it('returns completed status when the loop finishes', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(['completed', 'max_iterations']).toContain(result.status);
    });

    it('answers in prose, never with the raw tool JSON', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.final_answer).not.toMatch(/[{}"]/);
      expect(result.final_answer).not.toContain('Based on checks');
      expect(result.final_answer).not.toContain('بر اساس بررسی‌ها:');
    });

    it('labels each step in Persian when the question is Persian', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'اگر کاری عقب افتاده بگو' });

      const reasons = result.iterations.map((it) => it.step.reason ?? '').join(' ');
      expect(reasons.length).toBeGreaterThan(0);
      expect(reasons).not.toMatch(/start with tasks|check |list user tasks/);
    });
  });

  describe('max iterations', () => {
    it('stops at max 5 iterations', async () => {
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, check everything depending on status' });

      // The loop should not exceed 5 tool calls
      expect(result.tool_calls).toBeLessThanOrEqual(5);
      expect(result.iterations.length).toBeLessThanOrEqual(5);
    });
  });

  describe('error handling', () => {
    it('stops the loop when a tool fails', async () => {
      router.invoke = jest.fn(async () => {
        throw new Error('tool broken');
      });
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.status).toBe('failed');
      expect(result.iterations.length).toBe(1); // one failed call stops the loop
    });

    it('records the error in the iteration', async () => {
      router.invoke = jest.fn(async () => {
        throw new Error('network error');
      });
      const service = await makeService({ router, runs });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.iterations[0].error).toContain('network error');
    });
  });

  describe('no read tools available', () => {
    it('returns failed when no read tools exist', async () => {
      const emptyRegistry = new ToolRegistry();
      const service = await makeService({ router, runs, registry: emptyRegistry });

      const result = await service.execute('user-1', { message: 'if there are tasks, tell me' });

      expect(result.status).toBe('failed');
      expect(result.tool_calls).toBe(0);
    });
  });
});
