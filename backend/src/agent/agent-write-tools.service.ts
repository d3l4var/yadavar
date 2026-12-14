import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from '../tasks/tasks.service';
import { ToolRegistry } from './tool-registry';
import type { ToolDefinition } from './tool-contract';

/**
 * A2 — the write tools. A3.1 extends the set to the rest of a task's life.
 *
 * Six tools, all reversible: create, complete, update (title/due/priority), start,
 * uncomplete, and delete — which is a soft delete (`deleted_at`), so the summary says
 * "قابل بازگشت" instead of threatening the user with data loss that does not happen.
 *
 * Each definition carries a `summary` builder: the sentence a human approves. A
 * proposal that says `{"title":"…","due_date":"…"}` is not something anyone can
 * consent to — the summary is what makes approval a decision rather than a click.
 * That is why the tools accept an optional `task_title`: the id is what changes, but
 * "تکمیل کار 3f2a1b9c…" is not a sentence anyone can judge. It is display-only and
 * the handler ignores it.
 *
 * Each definition carries a `summary` builder: the sentence a human approves. A
 * proposal that says `{"title":"…","due_date":"…"}` is not something anyone can
 * consent to — the summary is what makes approval a decision rather than a click.
 */

export interface WriteToolDefinition<TIn extends z.ZodTypeAny = z.ZodTypeAny, TOut extends z.ZodTypeAny = z.ZodTypeAny>
  extends ToolDefinition<TIn, TOut> {
  /** One sentence describing the effect, built from the validated input. */
  summarize: (input: z.infer<TIn>) => string;
}

/**
 * Schemas live at module scope so a factory can name its own types. Declaring them
 * inside the factory forces the return type to fall back to `z.ZodTypeAny`, which
 * erases the handler's `input` to `unknown`.
 */
const CREATE_INPUT = z
  .object({
    title: z.string().trim().min(1).max(200),
    due_date: z.string().datetime().optional(),
    user_priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  })
  .strict();
const CREATE_OUTPUT = z.object({ id: z.string(), title: z.string(), status: z.string() });
const COMPLETE_INPUT = z.object({ task_id: z.string().uuid(), task_title: z.string().max(200).optional() }).strict();
const COMPLETE_OUTPUT = z.object({ id: z.string(), title: z.string(), status: z.string() });

const UPDATE_INPUT = z
  .object({
    task_id: z.string().uuid(),
    /** Display-only: makes the approval sentence name the task. Never applied. */
    task_title: z.string().max(200).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    due_date: z.string().datetime().optional(),
    user_priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  })
  .strict()
  .refine((value) => value.title !== undefined || value.due_date !== undefined || value.user_priority !== undefined, {
    message: 'at least one of title, due_date or user_priority is required',
  });

const DELETE_INPUT = z.object({ task_id: z.string().uuid(), task_title: z.string().max(200).optional() }).strict();
const STATUS_INPUT = z.object({ task_id: z.string().uuid(), task_title: z.string().max(200).optional() }).strict();

const label = (input: { task_id: string; task_title?: string }): string =>
  input.task_title ? `«${input.task_title}»` : `${input.task_id.slice(0, 8)}…`;

const formatDate = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(date);
};

@Injectable()
export class AgentWriteToolsService implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly tasks: TasksService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.tasksCreate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksComplete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksUpdate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksStart() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksUncomplete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksDelete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
  }

  private tasksCreate(): WriteToolDefinition<typeof CREATE_INPUT, typeof CREATE_OUTPUT> {
    return {
      name: 'tasks.create',
      version: 1,
      kind: 'write',
      description: 'Propose a new task. The user approves before it is created.',
      scopes: ['tasks.write'],
      input: CREATE_INPUT,
      output: CREATE_OUTPUT,
      summarize: (input) => {
        const due = formatDate(input.due_date);
        const priority = input.user_priority ? ` (${input.user_priority})` : '';
        return due ? `ساخت کار «${input.title}»${priority} با سررسید ${due}` : `ساخت کار «${input.title}»${priority}`;
      },
      handler: async (input, ctx) => {
        const created = await this.tasks.create(ctx.userId, {
          title: input.title,
          // The tool speaks ISO strings (a model can produce those); the service
          // speaks Date. Converting here keeps that difference in one place.
          ...(input.due_date ? { due_date: new Date(input.due_date) } : {}),
          ...(input.user_priority ? { user_priority: input.user_priority } : {}),
        });
        const task = created as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }

  private tasksComplete(): WriteToolDefinition<typeof COMPLETE_INPUT, typeof COMPLETE_OUTPUT> {
    return {
      name: 'tasks.complete',
      version: 1,
      kind: 'write',
      description: 'Propose completing a task. The user approves before it changes.',
      scopes: ['tasks.write'],
      input: COMPLETE_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => `تکمیل کار ${label(input)}`,
      handler: async (input, ctx) => {
        // Ownership is checked by the service; a foreign id must be a 404, never a
        // silent no-op that the proposal reports as applied.
        const updated = await this.tasks.update(ctx.userId, input.task_id, { status: 'COMPLETED' });
        const task = updated as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }
  private tasksUpdate(): WriteToolDefinition<typeof UPDATE_INPUT, typeof COMPLETE_OUTPUT> {
    return {
      name: 'tasks.update',
      version: 1,
      kind: 'write',
      description: 'Propose changing a task’s title, due date or priority. The user approves first.',
      scopes: ['tasks.write'],
      input: UPDATE_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => {
        const changes: string[] = [];
        if (input.title !== undefined) changes.push(`عنوان «${input.title}»`);
        if (input.due_date !== undefined) changes.push(`سررسید ${formatDate(input.due_date)}`);
        if (input.user_priority !== undefined) changes.push(`اولویت ${input.user_priority}`);
        return `تغییر ${changes.join(' و ')} در کار ${label(input)}`;
      },
      handler: async (input, ctx) => {
        const updated = await this.tasks.update(ctx.userId, input.task_id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.due_date !== undefined ? { due_date: new Date(input.due_date) } : {}),
          ...(input.user_priority !== undefined ? { user_priority: input.user_priority } : {}),
        });
        const task = updated as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }

  private tasksStart(): WriteToolDefinition<typeof STATUS_INPUT, typeof COMPLETE_OUTPUT> {
    return {
      name: 'tasks.start',
      version: 1,
      kind: 'write',
      description: 'Propose starting a task (status IN_PROGRESS). The user approves first.',
      scopes: ['tasks.write'],
      input: STATUS_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => `شروع کار ${label(input)}`,
      handler: async (input, ctx) => {
        const updated = await this.tasks.start(ctx.userId, input.task_id);
        const task = updated as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }

  private tasksUncomplete(): WriteToolDefinition<typeof STATUS_INPUT, typeof COMPLETE_OUTPUT> {
    return {
      name: 'tasks.uncomplete',
      version: 1,
      kind: 'write',
      description: 'Propose reopening a completed task. The user approves first.',
      scopes: ['tasks.write'],
      input: STATUS_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => `بازگرداندن کار ${label(input)} به حالت باز`,
      handler: async (input, ctx) => {
        const updated = await this.tasks.update(ctx.userId, input.task_id, { status: 'READY' });
        const task = updated as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }

  private tasksDelete(): WriteToolDefinition<typeof DELETE_INPUT, typeof COMPLETE_OUTPUT> {
    return {
      name: 'tasks.delete',
      version: 1,
      kind: 'write',
      description: 'Propose deleting a task (soft delete). The user approves first.',
      scopes: ['tasks.write'],
      input: DELETE_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => `حذف کار ${label(input)} (قابل بازگشت)`,
      handler: async (input, ctx) => {
        await this.tasks.remove(ctx.userId, input.task_id);
        return { id: input.task_id, title: input.task_title ?? '', status: 'DELETED' };
      },
    };
  }
}
