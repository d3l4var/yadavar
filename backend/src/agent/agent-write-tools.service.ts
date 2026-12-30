import { Injectable, OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { NotesService } from '../notes/notes.service';
import { CalendarService } from '../calendar/calendar.service';
import { PlanningService } from '../planning/planning.service';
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
 * A3.2 — tasks.update becomes the one tool a proactive suggestion uses. It gains
 * two things, both in service of undo:
 *   * a narrowly-scoped `status` field (READY, and IN_PROGRESS for undo only) —
 *     a stuck "in progress" task can be proposed back into the ranking pool,
 *     without opening every status transition to the model;
 *   * a `previous` payload in its result, recording exactly the fields the step
 *     changed with the values they held before — plan undo restores those
 *     instead of deleting the task.
 */

export interface WriteToolDefinition<TIn extends z.ZodTypeAny = z.ZodTypeAny, TOut extends z.ZodTypeAny = z.ZodTypeAny>
  extends ToolDefinition<TIn, TOut> {
  /** One sentence describing the effect, built from the validated input. */
  summarize: (input: z.infer<TIn>) => string;
}

const NOTE_CREATE_INPUT = z
  .object({
    content: z.string().trim().min(1).max(20_000),
    title: z.string().trim().max(500).optional(),
    privacy_level: z.enum(['PUBLIC', 'STANDARD', 'PRIVATE']).optional(),
  })
  .strict();
const NOTE_OUTPUT = z.object({ id: z.string(), title: z.string().nullable(), privacy_level: z.string() });

const NOTE_UPDATE_INPUT = z
  .object({
    note_id: z.string().uuid(),
    /** Display-only: names the note in the approval sentence. */
    note_title: z.string().max(500).optional(),
    title: z.string().trim().max(500).optional(),
    content: z.string().trim().min(1).max(20_000).optional(),
  })
  .strict()
  .refine((value) => value.title !== undefined || value.content !== undefined, {
    message: 'at least one of title or content is required',
  });

const NOTE_ID_INPUT = z.object({ note_id: z.string().uuid(), note_title: z.string().max(500).optional() }).strict();
const NOTE_CONVERT_INPUT = z
  .object({
    note_id: z.string().uuid(),
    note_title: z.string().max(500).optional(),
    selected_text: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();
const CONVERT_OUTPUT = z.object({ task_id: z.string(), title: z.string(), note_id: z.string() });

const EVENT_CREATE_INPUT = z
  .object({
    title: z.string().trim().min(1).max(200),
    start_at: z.string().datetime(),
    end_at: z.string().datetime(),
    calendar_id: z.string().uuid().optional(),
    entry_type: z.enum(['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT']).optional(),
    /** The «مکان» of a spoken request. */
    location: z.string().trim().max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    all_day: z.boolean().optional(),
  })
  .strict();
const EVENT_OUTPUT = z.object({ id: z.string(), title: z.string(), start_at: z.string(), end_at: z.string() });

const EVENT_UPDATE_INPUT = z
  .object({
    entry_id: z.string().uuid(),
    /** Display-only: names the event in the approval sentence. */
    entry_title: z.string().max(200).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    start_at: z.string().datetime().optional(),
    end_at: z.string().datetime().optional(),
  })
  .strict()
  .refine((value) => value.title !== undefined || value.start_at !== undefined || value.end_at !== undefined, {
    message: 'at least one of title, start_at or end_at is required',
  });

const PLAN_INPUT = z
  .object({
    days_ahead: z.number().int().min(1).max(30).optional(),
    delay_minutes: z.number().int().min(15).max(480).optional(),
  })
  .strict();

const PLAN_OUTPUT = z.object({
  change_set_id: z.string().nullable(),
  status: z.string(),
  /** True only when the user's own autonomy policy allowed the moves to apply. */
  applied: z.boolean(),
  moved: z.number(),
  pending: z.number(),
  reason: z.string().optional(),
});

const EVENT_ID_INPUT = z.object({ entry_id: z.string().uuid(), entry_title: z.string().max(200).optional() }).strict();

const eventLabel = (input: { entry_id: string; entry_title?: string }): string =>
  input.entry_title ? `«${input.entry_title}»` : `${input.entry_id.slice(0, 8)}…`;

const noteLabel = (input: { note_id: string; note_title?: string }): string =>
  input.note_title ? `«${input.note_title}»` : `${input.note_id.slice(0, 8)}…`;

/**
 * Schemas live at module scope so a factory can name its own types. Declaring them
 * inside the factory forces the return type to fall back to `z.ZodTypeAny`, which
 * erases the handler's `input` to `unknown`.
 */
/**
 * tasks.create v1 — the shape shipped before A3.3. Kept registered so a
 * proposal pinned to version 1 (an interactive proposal approved within its
 * 15-minute TTL across a deploy) still resolves instead of failing with
 * TOOL_VERSION_MISMATCH. New callers always get v2 (the registry resolves the
 * newest version by default).
 */
const CREATE_INPUT_V1 = z
  .object({
    title: z.string().trim().min(1).max(200),
    due_date: z.string().datetime().optional(),
    user_priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  })
  .strict();
const CREATE_OUTPUT_V1 = z.object({ id: z.string(), title: z.string(), status: z.string() });

const CREATE_INPUT = z
  .object({
    title: z.string().trim().min(1).max(200),
    due_date: z.string().datetime().optional(),
    user_priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
    // A3.3 — a sub-task is a task with a parent; the SPLIT template creates
    // its steps through this same tool, so the fields are first-class here
    // instead of a second create tool.
    parent_task_id: z.string().uuid().optional(),
    estimated_duration_minutes: z.number().int().min(5).max(480).optional(),
    /** A task's place/context (the «مکان» of a spoken request). */
    context: z.string().trim().max(100).optional(),
    /** Display-only: names the parent in the approval sentence; handler ignores it. */
    parent_task_title: z.string().max(200).optional(),
  })
  .strict();
const CREATE_OUTPUT = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  parent_task_id: z.string().nullable().optional(),
});
const COMPLETE_INPUT = z.object({ task_id: z.string().uuid(), task_title: z.string().max(200).optional() }).strict();
const COMPLETE_OUTPUT = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  /**
   * Undo payload (A3.2): tasks.update records exactly the fields the step
   * changed with the values they held before, so plan undo can restore them
   * instead of deleting the task. Other write tools do not set it — undo for
   * creates stays delete-based.
   */
  previous: z.record(z.string(), z.unknown()).optional(),
});

const UPDATE_INPUT = z
  .object({
    task_id: z.string().uuid(),
    /** Display-only: makes the approval sentence name the task. Never applied. */
    task_title: z.string().max(200).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    due_date: z.string().datetime().optional(),
    user_priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
    /**
     * A3.2 — the only status transitions this tool performs. 'READY' is what
     * a proactive suggestion proposes for a stalled task; 'IN_PROGRESS'
     * exists only so undo can restore the recorded previous state. Anything
     * else (COMPLETED, BLOCKED, …) has its own dedicated tool or is a manual
     * action, and the model cannot reach it through this path.
     */
    status: z.enum(['READY', 'IN_PROGRESS']).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.due_date !== undefined ||
      value.user_priority !== undefined ||
      value.status !== undefined,
    { message: 'at least one of title, due_date, user_priority or status is required' },
  );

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
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly calendar: CalendarService,
    private readonly planning: PlanningService,
  ) {}

  onModuleInit(): void {
    // A3.3 — tasks.create v1 stays registered beside v2: a proposal pinned to
    // version 1 before the deploy must still resolve when the user approves it.
    this.registry.register(this.tasksCreateV1() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksCreate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksComplete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksUpdate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksStart() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksUncomplete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.tasksDelete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.notesCreate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.notesUpdate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.notesDelete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.notesConvert() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.eventsCreate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.eventsUpdate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.eventsDelete() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.planningGenerate() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
    this.registry.register(this.planningRecovery() as unknown as ToolDefinition<z.ZodTypeAny, z.ZodTypeAny>);
  }

  /**
   * tasks.create v1 — retired shape, kept so pinned proposals still resolve.
   * It accepts exactly the pre-A3.3 fields; a v1 proposal never carries a
   * parent, and a caller that tries gets a validation error, not a silent
   * drop (the schema is `.strict()`).
   */
  private tasksCreateV1(): WriteToolDefinition<typeof CREATE_INPUT_V1, typeof CREATE_OUTPUT_V1> {
    return {
      name: 'tasks.create',
      version: 1,
      kind: 'write',
      description: 'Propose a new task. The user approves before it is created.',
      scopes: ['tasks.write'],
      input: CREATE_INPUT_V1,
      output: CREATE_OUTPUT_V1,
      summarize: (input) => {
        const due = formatDate(input.due_date);
        const priority = input.user_priority ? ` (${input.user_priority})` : '';
        return due ? `ساخت کار «${input.title}»${priority} با سررسید ${due}` : `ساخت کار «${input.title}»${priority}`;
      },
      handler: async (input, ctx) => {
        const created = await this.tasks.create(ctx.userId, {
          title: input.title,
          ...(input.due_date ? { due_date: new Date(input.due_date) } : {}),
          ...(input.user_priority ? { user_priority: input.user_priority } : {}),
        });
        const task = created as { id: string; title: string; status: string };
        return { id: task.id, title: task.title, status: task.status };
      },
    };
  }

  private tasksCreate(): WriteToolDefinition<typeof CREATE_INPUT, typeof CREATE_OUTPUT> {
    return {
      name: 'tasks.create',
      version: 2,
      kind: 'write',
      description:
        'Propose a new task, or a sub-task under an existing parent. The user approves before it is created.',
      scopes: ['tasks.write'],
      input: CREATE_INPUT,
      output: CREATE_OUTPUT,
      summarize: (input) => {
        const due = formatDate(input.due_date);
        const priority = input.user_priority ? ` (${input.user_priority})` : '';
        // A3.3 — a split step must name its parent and its length, or a
        // five-step approval is a list of sentences nobody can judge.
        if (input.parent_task_id) {
          const parent = input.parent_task_title ?? input.parent_task_id;
          const minutes = input.estimated_duration_minutes ? `${input.estimated_duration_minutes} دقیقه` : 'بدون مدت';
          return `ساخت گام «${input.title}» (${minutes}) زیر کار ${parent}`;
        }
        return due ? `ساخت کار «${input.title}»${priority} با سررسید ${due}` : `ساخت کار «${input.title}»${priority}`;
      },
      handler: async (input, ctx) => {
        const created = await this.tasks.create(ctx.userId, {
          title: input.title,
          // The tool speaks ISO strings (a model can produce those); the service
          // speaks Date. Converting here keeps that difference in one place.
          ...(input.due_date ? { due_date: new Date(input.due_date) } : {}),
          ...(input.user_priority ? { user_priority: input.user_priority } : {}),
          ...(input.parent_task_id ? { parent_task_id: input.parent_task_id } : {}),
          ...(input.estimated_duration_minutes
            ? { estimated_duration_minutes: input.estimated_duration_minutes }
            : {}),
          ...(input.context ? { context: input.context } : {}),
        });
        const task = created as { id: string; title: string; status: string; parent_task_id?: string | null };
        return {
          id: task.id,
          title: task.title,
          status: task.status,
          parent_task_id: task.parent_task_id ?? null,
        };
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
        // silent no-op that the proposal reports as applied. `complete()` is the
        // lifecycle route: it records the COMPLETED execution event the ranking
        // history reads, which a plain field update never did.
        const updated = await this.tasks.complete(ctx.userId, input.task_id);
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
      description:
        "Propose changing a task's title, due date or priority, or moving it back to READY. The user approves first.",
      scopes: ['tasks.write'],
      input: UPDATE_INPUT,
      output: COMPLETE_OUTPUT,
      summarize: (input) => {
        const changes: string[] = [];
        if (input.title !== undefined) changes.push(`عنوان «${input.title}»`);
        if (input.due_date !== undefined) changes.push(`سررسید ${formatDate(input.due_date)}`);
        if (input.user_priority !== undefined) changes.push(`اولویت ${input.user_priority}`);
        if (input.status !== undefined) {
          changes.push(input.status === 'READY' ? 'برگرداندن به حالت آماده' : 'برگرداندن به حالت در حال انجام');
        }
        return `تغییر ${changes.join(' و ')} در کار ${label(input)}`;
      },
      handler: async (input, ctx) => {
        // A3.2 — record what the step is about to change, so plan undo can put
        // it back. The read happens before the write, only on the caller's own
        // row, and only the fields the step actually changes are kept. A task
        // that does not exist simply leaves `previous` empty and the update
        // below fails the step with the same 404 as before.
        const before = await this.prisma.$queryRaw<
          { title: string | null; due_date: Date | null; user_priority: string | null; status: string }[]
        >`
          SELECT title, due_date, user_priority, status
          FROM tasks
          WHERE id = ${input.task_id}::uuid AND user_id = ${ctx.userId}::uuid
          LIMIT 1
        `;

        const updated = await this.tasks.update(ctx.userId, input.task_id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.due_date !== undefined ? { due_date: new Date(input.due_date) } : {}),
          ...(input.user_priority !== undefined ? { user_priority: input.user_priority } : {}),
          // IN_PROGRESS is a lifecycle transition: PATCH refuses it, so the tool
          // goes through start(), which records the STARTED event.
          ...(input.status === 'READY' ? { status: 'READY' as const } : {}),
        });
        const task = (input.status === 'IN_PROGRESS'
          ? await this.tasks.start(ctx.userId, input.task_id)
          : updated) as { id: string; title: string; status: string };

        const previous: Record<string, unknown> = {};
        if (before[0]) {
          if (input.title !== undefined) previous.title = before[0].title;
          if (input.due_date !== undefined) {
            previous.due_date = before[0].due_date ? new Date(before[0].due_date).toISOString() : null;
          }
          if (input.user_priority !== undefined) previous.user_priority = before[0].user_priority;
          if (input.status !== undefined) previous.status = before[0].status;
        }

        return {
          id: task.id,
          title: task.title,
          status: task.status,
          ...(Object.keys(previous).length > 0 ? { previous } : {}),
        };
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
  private notesCreate(): WriteToolDefinition<typeof NOTE_CREATE_INPUT, typeof NOTE_OUTPUT> {
    return {
      name: 'notes.create',
      version: 1,
      kind: 'write',
      description: 'Propose a new note. The user approves before it is created.',
      scopes: ['notes.write'],
      input: NOTE_CREATE_INPUT,
      output: NOTE_OUTPUT,
      summarize: (input) => {
        const title = input.title ? `«${input.title}»` : 'بدون عنوان';
        const privacy = input.privacy_level === 'PRIVATE' ? ' (خصوصی)' : '';
        return `ساخت یادداشت ${title}${privacy}`;
      },
      handler: async (input, ctx) => {
        const created = await this.notes.create(ctx.userId, {
          content: input.content,
          ...(input.title ? { title: input.title } : {}),
          ...(input.privacy_level ? { privacy_level: input.privacy_level } : {}),
        });
        const note = created as { id: string; title: string | null; privacy_level: string };
        return { id: note.id, title: note.title ?? null, privacy_level: note.privacy_level };
      },
    };
  }

  private notesUpdate(): WriteToolDefinition<typeof NOTE_UPDATE_INPUT, typeof NOTE_OUTPUT> {
    return {
      name: 'notes.update',
      version: 1,
      kind: 'write',
      description: "Propose changing a note's title or content. The user approves first.",
      scopes: ['notes.write'],
      input: NOTE_UPDATE_INPUT,
      output: NOTE_OUTPUT,
      summarize: (input) => {
        const what = input.title !== undefined ? `عنوان «${input.title}»` : 'متن';
        return `تغییر ${what} در یادداشت ${noteLabel({ note_id: input.note_id, note_title: input.note_title })}`;
      },
      handler: async (input, ctx) => {
        const updated = await this.notes.update(ctx.userId, input.note_id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.content !== undefined ? { content: input.content } : {}),
        });
        const note = updated as { id: string; title: string | null; privacy_level: string };
        return { id: note.id, title: note.title ?? null, privacy_level: note.privacy_level };
      },
    };
  }

  private notesDelete(): WriteToolDefinition<typeof NOTE_ID_INPUT, typeof NOTE_OUTPUT> {
    return {
      name: 'notes.delete',
      version: 1,
      kind: 'write',
      description: 'Propose archiving a note (recoverable). The user approves first.',
      scopes: ['notes.write'],
      input: NOTE_ID_INPUT,
      output: NOTE_OUTPUT,
      summarize: (input) => `حذف یادداشت ${noteLabel(input)} (قابل بازگشت)`,
      handler: async (input, ctx) => {
        await this.notes.remove(ctx.userId, input.note_id);
        return { id: input.note_id, title: input.note_title ?? null, privacy_level: 'ARCHIVED' };
      },
    };
  }

  private notesConvert(): WriteToolDefinition<typeof NOTE_CONVERT_INPUT, typeof CONVERT_OUTPUT> {
    return {
      name: 'notes.convert_to_task',
      version: 1,
      kind: 'write',
      description: 'Propose turning a note into a task. The user approves first.',
      scopes: ['notes.write', 'tasks.write'],
      input: NOTE_CONVERT_INPUT,
      output: CONVERT_OUTPUT,
      summarize: (input) => `تبدیل یادداشت ${noteLabel(input)} به کار`,
      handler: async (input, ctx) => {
        // `convertToTask` needs a snippet; the note's own title is the honest default
        // when the user approved "turn this note into a task" without selecting text.
        const result = await this.notes.convertToTask(ctx.userId, input.note_id, {
          selected_text: input.selected_text ?? input.note_title ?? 'یادداشت',
          ...(input.note_title ? { title: input.note_title } : {}),
        });
        const task = result.task as { id: string; title: string };
        return { task_id: task.id, title: task.title, note_id: input.note_id };
      },
    };
  }
  private eventsCreate(): WriteToolDefinition<typeof EVENT_CREATE_INPUT, typeof EVENT_OUTPUT> {
    return {
      name: 'events.create',
      version: 1,
      kind: 'write',
      description: 'Propose a calendar event. The user approves before it is created.',
      scopes: ['calendar.write'],
      input: EVENT_CREATE_INPUT,
      output: EVENT_OUTPUT,
      summarize: (input) => {
        const start = new Date(input.start_at);
        const end = new Date(input.end_at);
        const day = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(start);
        const clock = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}–${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
        return `ساخت رویداد «${input.title}» در ${day} ساعت ${clock}`;
      },
      handler: async (input, ctx) => {
        // The agent does not own a calendar choice: it uses the user's first calendar
        // unless the caller named one. A meeting is a commitment, so the default entry
        // type is FIXED_COMMITMENT — the product's own rule is that those do not move
        // without approval, and the user is approving this one.
        let calendarId = input.calendar_id;
        if (!calendarId) {
          const calendars = (await this.calendar.listCalendars(ctx.userId)) as Array<{ id: string }>;
          calendarId = calendars[0]?.id;
        }
        if (!calendarId) throw new Error('no calendar to create the event in');

        const created = await this.calendar.createEntry(ctx.userId, {
          calendar_id: calendarId,
          entry_type: input.entry_type ?? 'FIXED_COMMITMENT',
          title: input.title,
          start_at: new Date(input.start_at),
          end_at: new Date(input.end_at),
          ...(input.location ? { location: input.location } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.all_day ? { all_day: true } : {}),
        });
        const entry = created as { id: string; title: string; start_at: Date | string; end_at: Date | string };
        return {
          id: entry.id,
          title: entry.title,
          start_at: new Date(entry.start_at).toISOString(),
          end_at: new Date(entry.end_at).toISOString(),
        };
      },
    };
  }

  private eventsUpdate(): WriteToolDefinition<typeof EVENT_UPDATE_INPUT, typeof EVENT_OUTPUT> {
    return {
      name: 'events.update',
      version: 1,
      kind: 'write',
      description: "Propose changing an event's title or time. The user approves first.",
      scopes: ['calendar.write'],
      input: EVENT_UPDATE_INPUT,
      output: EVENT_OUTPUT,
      summarize: (input) => {
        const changes: string[] = [];
        if (input.title !== undefined) changes.push(`عنوان «${input.title}»`);
        if (input.start_at !== undefined) {
          const start = new Date(input.start_at);
          changes.push(`شروع ${new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(start)}`);
        }
        if (input.end_at !== undefined) {
          const end = new Date(input.end_at);
          changes.push(`پایان ${new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(end)}`);
        }
        return `تغییر ${changes.join(' و ')} در رویداد ${eventLabel(input)}`;
      },
      handler: async (input, ctx) => {
        const updated = await this.calendar.updateEntry(ctx.userId, input.entry_id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.start_at !== undefined ? { start_at: new Date(input.start_at) } : {}),
          ...(input.end_at !== undefined ? { end_at: new Date(input.end_at) } : {}),
          // The product's rule is that a fixed commitment does not move without
          // explicit confirmation. This tool only runs after a human approved a
          // proposal for exactly this change — the approval *is* the confirmation,
          // and the proposal id is the evidence of it.
          requires_confirmation: true,
        });
        const entry = updated as { id: string; title: string; start_at: Date | string; end_at: Date | string };
        return {
          id: entry.id,
          title: entry.title,
          start_at: new Date(entry.start_at).toISOString(),
          end_at: new Date(entry.end_at).toISOString(),
        };
      },
    };
  }

  private eventsDelete(): WriteToolDefinition<typeof EVENT_ID_INPUT, typeof EVENT_OUTPUT> {
    return {
      name: 'events.delete',
      version: 1,
      kind: 'write',
      description: 'Propose deleting a calendar event. The user approves first.',
      scopes: ['calendar.write'],
      input: EVENT_ID_INPUT,
      output: EVENT_OUTPUT,
      summarize: (input) => `حذف رویداد ${eventLabel(input)}`,
      handler: async (input, ctx) => {
        await this.calendar.deleteEntry(ctx.userId, input.entry_id);
        return { id: input.entry_id, title: input.entry_title ?? '', start_at: new Date(0).toISOString(), end_at: new Date(0).toISOString() };
      },
    };
  }
  /**
   * Planning is the one place where the agent must not decide for the user.
   *
   * The product already has the machinery: `generateChangeSet` builds a set of
   * proposed moves and marks it AUTO_APPROVED only when the user's own autonomy
   * policy says so. This tool never applies anything the policy did not allow — it
   * generates, then applies only if the set came back AUTO_APPROVED, and otherwise
   * leaves it pending in the planning page for review.
   */
  private planningGenerate(): WriteToolDefinition<typeof PLAN_INPUT, typeof PLAN_OUTPUT> {
    return {
      name: 'planning.generate',
      version: 1,
      kind: 'write',
      description: 'Propose a plan for the next days. Moves apply only if the user’s autonomy policy allows.',
      scopes: ['planning.write'],
      input: PLAN_INPUT,
      output: PLAN_OUTPUT,
      summarize: (input) =>
        `ساخت برنامه برای ${input.days_ahead ?? 7} روز آینده (جابه‌جایی‌ها فقط اگر سیاست خودت اجازه بدهد اعمال می‌شوند)`,
      handler: async (input, ctx) => {
        const generated = await this.planning.generateChangeSet(ctx.userId, {
          // The agent's request is a user request by definition — it exists because the
          // user asked for a plan, and the approval is the evidence.
          trigger_type: 'USER_REQUEST',
          context: {
            ...(input.days_ahead ? { days_ahead: input.days_ahead } : {}),
            ...(input.delay_minutes ? { delay_minutes: input.delay_minutes } : {}),
          },
        });
        const set = generated as { id?: string; status?: string; change_set_items?: unknown[] };
        const moved = set.change_set_items?.length ?? 0;

        if (!set.id) {
          return { change_set_id: null, status: 'EMPTY', applied: false, moved: 0, pending: 0, reason: 'nothing_to_plan' };
        }
        if (set.status !== 'AUTO_APPROVED') {
          return {
            change_set_id: set.id,
            status: String(set.status),
            applied: false,
            moved: 0,
            pending: moved,
            reason: 'needs_review',
          };
        }
        await this.planning.applyAuto(ctx.userId, set.id);
        return { change_set_id: set.id, status: 'APPLIED', applied: true, moved, pending: 0 };
      },
    };
  }

  private planningRecovery(): WriteToolDefinition<typeof PLAN_INPUT, typeof PLAN_OUTPUT> {
    return {
      name: 'planning.recovery',
      version: 1,
      kind: 'write',
      description: 'Propose a recovery plan after a disruption. Same autonomy rule as planning.generate.',
      scopes: ['planning.write'],
      input: PLAN_INPUT,
      output: PLAN_OUTPUT,
      summarize: () => 'ساخت برنامهٔ جبران پس از اختلال (با همان قاعدهٔ اختیار)',
      handler: async (input, ctx) => {
        const recovered = await this.planning.proposeRecovery(ctx.userId);
        const set = (recovered as { change_set?: { id?: string; status?: string; change_set_items?: unknown[] } | null }).change_set;
        const reason = (recovered as { reason?: string }).reason;

        if (!set?.id) {
          return {
            change_set_id: null,
            status: 'EMPTY',
            applied: false,
            moved: 0,
            pending: 0,
            ...(reason ? { reason } : {}),
          };
        }
        const moved = set.change_set_items?.length ?? 0;
        if (set.status !== 'AUTO_APPROVED') {
          return { change_set_id: set.id, status: String(set.status), applied: false, moved: 0, pending: moved, reason: 'needs_review' };
        }
        await this.planning.applyAuto(ctx.userId, set.id);
        return { change_set_id: set.id, status: 'APPLIED', applied: true, moved, pending: 0 };
      },
    };
  }
}
