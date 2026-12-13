import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { TasksService } from '../tasks/tasks.service';
import { ToolRegistry } from './tool-registry';
import type { ToolDefinition } from './tool-contract';

/**
 * A2 — the write tools.
 *
 * Two, deliberately. A2 is the phase where the agent may *propose* a change, and
 * the smallest honest set is "add a task" and "complete a task": they are the two
 * things this product is actually for, and they are reversible (delete, or set the
 * status back). Nothing that destroys data belongs here until the confirmation
 * flow has been in use for a while.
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
const COMPLETE_INPUT = z.object({ task_id: z.string().uuid() }).strict();
const COMPLETE_OUTPUT = z.object({ id: z.string(), title: z.string(), status: z.string() });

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
      summarize: (input) => `تکمیل کار ${input.task_id.slice(0, 8)}…`,
      handler: async (input, ctx) => {
        // Ownership is checked by the service; a foreign id must be a 404, never a
        // silent no-op that the proposal reports as applied.
        const updated = await this.tasks.update(ctx.userId, input.task_id, { status: 'COMPLETED' });
        const task = updated as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }
}