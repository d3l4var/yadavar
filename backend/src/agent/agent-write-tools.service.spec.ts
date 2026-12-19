/**
 * A3.3 — the write tools' approval sentences and the versioned tasks.create.
 *
 * The `summarize` output is what the user reads in the proposal row before
 * approving, so it is pinned here for all three shapes: plain, dated/priority,
 * and a split step (parent + minutes). The version tests pin the deploy
 * guarantee: tasks.create v1 stays registered beside v2, `resolve` without a
 * version returns v2, and a v1 proposal cannot smuggle a parent field in.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { AgentWriteToolsService } from './agent-write-tools.service';
import { ToolRegistry } from './tool-registry';
import type { WriteToolDefinition } from './agent-write-tools.service';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { TasksService } from '../tasks/tasks.service';
import type { NotesService } from '../notes/notes.service';
import type { CalendarService } from '../calendar/calendar.service';
import type { PlanningService } from '../planning/planning.service';

function harness() {
  const registry = new ToolRegistry();
  const tasksCreate = jest.fn(async (_userId: string, dto: Record<string, unknown>) => ({
    id: '3f2a1b9c-1111-4111-8111-111111111111',
    title: dto.title as string,
    status: 'INBOX',
    parent_task_id: (dto.parent_task_id as string | undefined) ?? null,
  }));
  const tasks = { create: tasksCreate } as unknown as TasksService;
  const service = new AgentWriteToolsService(
    registry,
    {} as PrismaService,
    tasks,
    {} as NotesService,
    {} as CalendarService,
    {} as PlanningService,
  );
  service.onModuleInit();
  return { registry, tasksCreate };
}

const createTool = (registry: ToolRegistry, version?: number) =>
  registry.resolve('tasks.create', version) as unknown as WriteToolDefinition;

const ctx = { userId: 'user-1', scopes: ['tasks.write'], runId: 'run-1' };

describe('A3.3 — tasks.create summarize', () => {
  it('plain task: names the title and nothing else', () => {
    const { registry } = harness();
    const tool = createTool(registry);
    expect(tool.summarize({ title: 'گزارش' })).toBe('ساخت کار «گزارش»');
  });

  it('dated task with priority: names the priority and the due date', () => {
    const { registry } = harness();
    const tool = createTool(registry);
    const sentence = tool.summarize({
      title: 'گزارش',
      user_priority: 'HIGH',
      due_date: '2026-12-19T20:29:59.999Z',
    });
    expect(sentence).toContain('ساخت کار «گزارش»');
    expect(sentence).toContain('(HIGH)');
    expect(sentence).toContain('با سررسید');
  });

  it('split step: names the parent and the step length', () => {
    const { registry } = harness();
    const tool = createTool(registry);
    const sentence = tool.summarize({
      title: 'گام اول: شروع گزارش',
      parent_task_id: '3f2a1b9c-2222-4222-8222-222222222222',
      parent_task_title: 'گزارش فصلی',
      estimated_duration_minutes: 14,
    });
    expect(sentence).toBe('ساخت گام «گام اول: شروع گزارش» (14 دقیقه) زیر کار گزارش فصلی');
    // Without a display title the id is the fallback, never an empty name.
    const fallback = tool.summarize({
      title: 'گام دوم',
      parent_task_id: '3f2a1b9c-2222-4222-8222-222222222222',
    });
    expect(fallback).toContain('بدون مدت');
    expect(fallback).toContain('3f2a1b9c-2222-4222-8222-222222222222');
  });
});

describe('A3.3 — tasks.create versions', () => {
  it('registers v1 beside v2 and resolves the newest by default', () => {
    const { registry } = harness();
    expect(createTool(registry).version).toBe(2);
    expect(createTool(registry, 1).version).toBe(1);
    // The listing advertises only the newest version.
    const listed = registry.list({ kind: 'write' }).filter((t) => t.name === 'tasks.create');
    expect(listed).toHaveLength(1);
    expect(listed[0].version).toBe(2);
  });

  it('a pinned v1 proposal still resolves and creates a plain task', async () => {
    const { registry, tasksCreate } = harness();
    const v1 = createTool(registry, 1);
    const input = v1.input.parse({ title: 'کار قدیمی' });
    const result = await v1.handler(input, ctx as never);
    expect(tasksCreate).toHaveBeenCalledWith('user-1', { title: 'کار قدیمی' });
    expect(result).toEqual({
      id: '3f2a1b9c-1111-4111-8111-111111111111',
      title: 'کار قدیمی',
      status: 'INBOX',
    });
  });

  it('v1 refuses the A3.3 fields instead of silently dropping them', () => {
    const { registry } = harness();
    const v1 = createTool(registry, 1);
    const parsed = v1.input.safeParse({
      title: 'گام',
      parent_task_id: '3f2a1b9c-2222-4222-8222-222222222222',
    });
    expect(parsed.success).toBe(false);
  });

  it('v2 passes parent and estimate through to the service', async () => {
    const { registry, tasksCreate } = harness();
    const v2 = createTool(registry);
    const input = v2.input.parse({
      title: 'گام اول',
      parent_task_id: '3f2a1b9c-2222-4222-8222-222222222222',
      parent_task_title: 'گزارش فصلی',
      estimated_duration_minutes: 14,
    });
    await v2.handler(input, ctx as never);
    expect(tasksCreate).toHaveBeenCalledWith('user-1', {
      title: 'گام اول',
      parent_task_id: '3f2a1b9c-2222-4222-8222-222222222222',
      estimated_duration_minutes: 14,
    });
  });
});
