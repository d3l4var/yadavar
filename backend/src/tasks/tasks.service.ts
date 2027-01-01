import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type tasks } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { LabelsService } from '../labels/labels.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { CalendarService } from '../calendar/calendar.service';
import { RankingService } from '../ranking/ranking.service';
import { decodeCursor, encodeCursor, resolveLimit } from '../common/pagination';
import { executionReadiness, proposeSubtasks, systemRanking } from './task-scoring';
import {
  assertPatchableStatus,
  transitionLifecycle,
  type LifecycleTransition,
  type TaskStatus as LifecycleStatus,
} from './task-lifecycle';

const Priority = z.enum(['LOW', 'MEDIUM', 'HIGH']);
const TaskStatus = z.enum(['INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED', 'STUCK', 'CANCELED', 'ARCHIVED']);

export const TaskCreateSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().optional(),
  user_priority: Priority.optional(),
  estimated_duration_minutes: z.number().int().positive().optional(),
  due_date: z.coerce.date().optional(),
  energy_level: Priority.optional(),
  context: z.string().max(100).optional(),
  parent_task_id: z.string().uuid().optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  /** Explicit calendar block; omitted → resolved from the time automatically. */
  block_id: z.string().uuid().nullable().optional(),
});

export const TaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().nullable().optional(),
  status: TaskStatus.optional(),
  user_priority: Priority.nullable().optional(),
  estimated_duration_minutes: z.number().int().positive().nullable().optional(),
  actual_duration_minutes: z.number().int().positive().nullable().optional(),
  due_date: z.coerce.date().nullable().optional(),
  energy_level: Priority.nullable().optional(),
  context: z.string().max(100).nullable().optional(),
  scheduled_slot_id: z.string().uuid().nullable().optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  /** Explicit block assignment; null detaches the task from its block. */
  block_id: z.string().uuid().nullable().optional(),
});

/**
 * Bulk operations on a selection.
 *
 * The list pages let the user tick rows and act on them at once; doing that as N
 * single requests would be N round trips against a 100/min limit and would leave
 * the selection half-applied when one of them failed. One statement per action,
 * scoped by `user_id`, returns how many rows it actually touched — a foreign id
 * in the selection is simply not affected, and the caller is told so.
 */
export const TaskBulkSchema = z
  .object({
    action: z.enum(['delete', 'status']),
    ids: z.array(z.string().uuid()).min(1).max(100),
    status: TaskStatus.optional(),
  })
  .refine((value) => value.action !== 'status' || !!value.status, {
    message: 'status is required when action is "status"',
    path: ['status'],
  });

export const ScheduleTaskSchema = z
  .object({
    calendar_id: z.string().uuid(),
    start_at: z.coerce.date(),
    end_at: z.coerce.date(),
  })
  .refine((value) => value.end_at.getTime() > value.start_at.getTime(), {
    message: 'end_at must be after start_at',
    path: ['end_at'],
  });

export const BreakdownSchema = z.object({
  mode: z.enum(['manual', 'ai_suggested']),
  subtasks: z.array(z.object({ title: z.string().trim().min(1), estimated_duration_minutes: z.number().int().positive().optional() })).optional(),
});

export const ProgressStepCreateSchema = z.object({ title: z.string().trim().min(1).max(500) });
export const ProgressStepUpdateSchema = z.object({ is_completed: z.boolean() });
export const AssistStartSchema = z.object({
  progress_step_id: z.string().uuid().optional(),
  confirm_micro_start: z.boolean().optional(),
}).refine((value) => Boolean(value.progress_step_id) !== Boolean(value.confirm_micro_start), {
  message: 'Choose one suggested progress step or explicitly confirm the micro-start',
});

/** A task row as `hydrate` receives it: with its progress steps included. */
type TaskWithSteps = Prisma.tasksGetPayload<{ include: { task_progress_steps: true } }>;

/** Whatever client a write runs against: an interactive transaction or the plain client. */
type QueryClient = Prisma.TransactionClient | PrismaService;

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelsService,
    private readonly calendar: CalendarService,
    private readonly ranking: RankingService,
    private readonly bus: EventBusService,
  ) {}

  // ---------- Read ----------
  /**
   * Task list, keyset-paginated (#123 P2 — the list used to stop at 100 rows).
   *
   * Order: system_ranking desc with unranked tasks last (they used to sort
   * first, ahead of ranked ones), then created_at desc, then id desc — the id
   * tie-break is what keeps a cursor page stable when two rows share a
   * timestamp. One extra row is read to learn whether another page exists; it
   * is not returned. `data` stays an array so existing callers keep working and
   * `meta.pagination` carries the cursor.
   */
  async list(userId: string, q: Record<string, string | undefined>) {
    const limit = resolveLimit(q);
    const baseWhere: Prisma.tasksWhereInput = {
      user_id: userId,
      deleted_at: null,
      ...(q.status ? { status: q.status as Prisma.tasksWhereInput['status'] } : {}),
      ...(q.context ? { context: q.context } : {}),
      ...(q.parent_task_id ? { parent_task_id: q.parent_task_id } : {}),
      ...(q.energy_level ? { energy_level: q.energy_level as Prisma.tasksWhereInput['energy_level'] } : {}),
      ...(q.due_before ? { due_date: { lte: new Date(q.due_before) } } : {}),
      ...(q.due_after ? { due_date: { gte: new Date(q.due_after) } } : {}),
      ...(q.is_quick_win === 'true' ? { estimated_duration_minutes: { lte: 2 } } : {}),
      ...(q.label_id ? { label_relations: { some: { label_id: q.label_id, entity_type: 'TASK' } } } : {}),
    };
    const cursor = decodeCursor<{ rank: string | null; created_at: string; id: string }>(q.cursor);
    const rows = await this.prisma.tasks.findMany({
      where: cursor ? { AND: [baseWhere, afterTaskCursor(cursor)] } : baseWhere,
      orderBy: [{ system_ranking: { sort: 'desc', nulls: 'last' } }, { created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { task_progress_steps: { orderBy: { step_number: 'asc' } } },
    });
    const has_more = rows.length > limit;
    const page = has_more ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      data: await this.hydrate(userId, page),
      meta: {
        pagination: {
          cursor:
            has_more && last
              ? encodeCursor({
                  rank: last.system_ranking === null ? null : last.system_ranking.toString(),
                  created_at: last.created_at.toISOString(),
                  id: last.id,
                })
              : null,
          has_more,
          total_estimate: null,
        },
      },
    };
  }

  async get(userId: string, id: string) {
    const task = await this.prisma.tasks.findFirst({
      where: { id, user_id: userId, deleted_at: null },
      include: { task_progress_steps: { orderBy: { step_number: 'asc' } } },
    });
    if (!task) throw AppError.notFound('Task', id);
    const [withLabels] = await this.hydrate(userId, [task]);
    return withLabels;
  }

  /**
   * F04 (Time Awareness): minutes elapsed since a timestamp, rounded up to at
   * least one minute. Used to infer actual duration when the user completes a
   * task without reporting one.
   */
  private minutesSince(from: Date | null | undefined): number {
    if (!from) return 1;
    const elapsedMs = Date.now() - new Date(from).getTime();
    return Math.max(1, Math.round(elapsedMs / 60_000));
  }

  /**
   * Which calendar block a task belongs to: an explicit `block_id` wins,
   * otherwise the block covering its due date / preferred window is used.
   * A block only ever comes from the caller's own calendars.
   */
  private async resolveBlockId(
    userId: string,
    dto: {
      block_id?: string | null;
      due_date?: Date | null;
      preferred_time_window_start?: Date | null;
    },
  ): Promise<string | null> {
    if (dto.block_id !== undefined) return dto.block_id ?? null;
    const at: Date | null | undefined = dto.due_date ?? dto.preferred_time_window_start ?? null;
    const block = await this.calendar.resolveBlockFor(userId, at);
    return block?.id ?? null;
  }

  private async hydrate(userId: string, rows: TaskWithSteps[]) {
    const ids = rows.map((r) => r.id);
    const labelMap = await this.labels.labelsFor('TASK', ids);
    const subtasks = ids.length
      ? await this.prisma.tasks.findMany({ where: { parent_task_id: { in: ids }, deleted_at: null }, orderBy: { created_at: 'asc' } })
      : [];
    const subLabelMap = await this.labels.labelsFor('TASK', subtasks.map((s) => s.id));
    return rows.map((r) => {
      const steps = r.task_progress_steps ?? [];
      return {
        ...r,
        task_progress_steps: undefined,
        labels: labelMap.get(r.id) ?? [],
        subtasks: subtasks
          .filter((s) => s.parent_task_id === r.id)
          .map((s) => ({ ...s, labels: subLabelMap.get(s.id) ?? [] })),
        progress_steps: steps,
        completed_steps: steps.filter((s) => s.is_completed).length,
        total_steps: steps.length,
      };
    });
  }

  // ---------- Write ----------
  async create(userId: string, dto: z.infer<typeof TaskCreateSchema>) {
    if (dto.parent_task_id) {
      const parent = await this.prisma.tasks.findFirst({ where: { id: dto.parent_task_id, user_id: userId, deleted_at: null } });
      if (!parent) throw AppError.notFound('Parent task', dto.parent_task_id);
    }
    const task = await this.prisma.tasks.create({
      data: {
        user_id: userId,
        title: dto.title,
        description: dto.description ?? null,
        status: 'INBOX',
        user_priority: dto.user_priority ?? null,
        estimated_duration_minutes: dto.estimated_duration_minutes ?? null,
        due_date: dto.due_date ?? null,
        energy_level: dto.energy_level ?? null,
        context: dto.context ?? null,
        parent_task_id: dto.parent_task_id ?? null,
        system_ranking: systemRanking({ user_priority: dto.user_priority, due_date: dto.due_date, estimated_duration_minutes: dto.estimated_duration_minutes }),
        execution_readiness: executionReadiness({ user_priority: dto.user_priority, due_date: dto.due_date, estimated_duration_minutes: dto.estimated_duration_minutes }),
        scheduled_slot_id: await this.resolveBlockId(userId, dto),
      },
    });
    await this.labels.assignMany(userId, dto.label_ids, 'TASK', task.id);
    // The bus decouples this from webhooks: a subscriber that is down (or slow)
    // must never fail a create, and `integrations/` must not become a dependency
    // of `tasks/`.
    this.bus.emit({
      type: 'task.created',
      userId,
      payload: { task_id: task.id, title: task.title, status: task.status, due_date: task.due_date },
      timestamp: new Date(),
    });
    return this.get(userId, task.id);
  }

  /**
   * The transactional core of a task update: read the current row, apply the
   * patch, recompute ranking/readiness, re-file the block, replace labels —
   * all against one `client`, so callers choose the transaction boundary.
   * Nothing observable happens here: no events, no re-read, no HTTP-shaped
   * response. Returns the minimal state the caller needs to publish the
   * domain event *after* the transaction commits.
   */
  private async applyTaskUpdate(
    client: QueryClient,
    userId: string,
    id: string,
    dto: z.infer<typeof TaskUpdateSchema>,
  ): Promise<{ previous_status: string; title: string }> {
    const current = await client.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!current) throw AppError.notFound('Task', id);

    // Block membership: an explicit block_id wins; otherwise re-resolve when the
    // task's time moved, so editing the time re-files the task under the right block.
    // `preferred_time_window_start` is set by the planning engine, not by this
    // endpoint (it is not in TaskUpdateSchema or the OpenAPI contract), so the
    // second clause was always `undefined !== undefined`.
    const timeChanged = dto.due_date !== undefined;
    const nextBlockId =
      dto.block_id !== undefined || dto.scheduled_slot_id !== undefined
        ? (dto.block_id ?? dto.scheduled_slot_id ?? null)
        : timeChanged
          ? // `dto.due_date` is defined here (timeChanged means it was sent); an
            // explicit null must reach resolveBlockId so clearing the date re-files
            // the task instead of resolving against the old date.
            await this.resolveBlockId(userId, { ...dto, due_date: dto.due_date })
          : undefined;

    await client.tasks.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.user_priority !== undefined ? { user_priority: dto.user_priority } : {}),
        ...(dto.estimated_duration_minutes !== undefined ? { estimated_duration_minutes: dto.estimated_duration_minutes } : {}),
        ...(dto.actual_duration_minutes !== undefined ? { actual_duration_minutes: dto.actual_duration_minutes } : {}),
        ...(dto.due_date !== undefined ? { due_date: dto.due_date } : {}),
        ...(dto.energy_level !== undefined ? { energy_level: dto.energy_level } : {}),
        ...(dto.context !== undefined ? { context: dto.context } : {}),
        ...(nextBlockId !== undefined ? { scheduled_slot_id: nextBlockId } : {}),
        // Presence, not `??`: clearing priority/due date/duration (null) must
        // recompute the scores from the cleared values, not from the old ones.
        system_ranking: systemRanking({
          user_priority: dto.user_priority !== undefined ? dto.user_priority : current.user_priority,
          due_date: dto.due_date !== undefined ? dto.due_date : current.due_date,
          estimated_duration_minutes:
            dto.estimated_duration_minutes !== undefined
              ? dto.estimated_duration_minutes
              : current.estimated_duration_minutes,
        }),
        execution_readiness: executionReadiness({
          user_priority: dto.user_priority !== undefined ? dto.user_priority : current.user_priority,
          due_date: dto.due_date !== undefined ? dto.due_date : current.due_date,
          estimated_duration_minutes:
            dto.estimated_duration_minutes !== undefined
              ? dto.estimated_duration_minutes
              : current.estimated_duration_minutes,
        }),
      },
    });
    // Labels replace inside the same transaction: the delete + create pair must
    // never survive a rolled-back task update (and vice versa).
    await this.labels.replaceMany(userId, dto.label_ids, 'TASK', id, client as Prisma.TransactionClient);
    // A status change is a lifecycle transition, not a field edit: it goes
    // through the same guarded write + execution event as start/complete/bulk.
    // `update()` has already refused the lifecycle-only statuses, so this is
    // INBOX/READY — a reopen, which records PAUSED when the task was running.
    if (dto.status !== undefined) {
      await transitionLifecycle(client, userId, [id], dto.status as LifecycleStatus);
    }
    return { previous_status: current.status, title: dto.title ?? current.title };
  }

  async update(userId: string, id: string, dto: z.infer<typeof TaskUpdateSchema>) {
    if (dto.status !== undefined) assertPatchableStatus(dto.status as LifecycleStatus);
    await this.prisma.$transaction((tx) => this.applyTaskUpdate(tx, userId, id, dto));
    return this.get(userId, id);
  }

  /**
   * Delete tasks and reconcile their calendar memberships in the same transaction.
   * Task rows are locked in stable id order before any calendar row is touched.
   * A task-owned block is deleted only when no active task outside this deletion
   * set still references it; otherwise ownership is cleared and the block becomes
   * a regular shared calendar block.
   */
  private async deleteTasksWithClient(client: Prisma.TransactionClient, userId: string, ids: string[]) {
    const unique = [...new Set(ids)].sort();
    if (unique.length === 0) return 0;

    await client.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM tasks
      WHERE id IN (${Prisma.join(unique)})
        AND user_id = ${userId}::uuid
        AND deleted_at IS NULL
      ORDER BY id
      FOR UPDATE
    `;

    const tasks = await client.tasks.findMany({
      where: { id: { in: unique }, user_id: userId, deleted_at: null },
      select: { id: true, scheduled_slot_id: true },
      orderBy: { id: 'asc' },
    });
    if (tasks.length === 0) return 0;

    const taskIds = tasks.map((task) => task.id);
    // Query ownership by its back-reference, not by scheduled_slot_id: this
    // also repairs a pre-existing orphaned owned block during task deletion.
    const ownedEntries = await client.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        source_entity_type: 'TASK',
        source_entity_id: { in: taskIds },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });

    // Lock owned calendar entries after task rows, in the same stable order.
    if (ownedEntries.length) {
      const entryIds = ownedEntries.map((entry) => entry.id);
      await client.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM calendar_entries
        WHERE id IN (${Prisma.join(entryIds)})
        ORDER BY id
        FOR UPDATE
      `;

      for (const entry of ownedEntries) {
        const survivingReferences = await client.tasks.count({
          where: {
            scheduled_slot_id: entry.id,
            deleted_at: null,
            id: { notIn: taskIds },
          },
        });
        if (survivingReferences > 0) {
          // The block is still in use: relinquish ownership, do not delete it.
          await client.calendar_entries.update({
            where: { id: entry.id },
            data: { source_entity_type: null, source_entity_id: null },
          });
        } else {
          await this.calendar.deleteEntryWithClient(client, userId, entry.id);
        }
      }
    }

    const deleted = await client.tasks.updateMany({
      where: { id: { in: taskIds }, user_id: userId, deleted_at: null },
      data: { deleted_at: new Date(), scheduled_slot_id: null },
    });
    return deleted.count;
  }

  /**
   * Delete or re-status a selection. Both paths are transactional; the status
   * path records one execution event per real change, while delete reconciles
   * calendar ownership before soft-deleting the selected tasks.
   */
  async bulk(userId: string, dto: z.infer<typeof TaskBulkSchema>) {
    const ids = [...new Set(dto.ids)];
    if (dto.action === 'delete') {
      const affected = await this.prisma.$transaction((tx) => this.deleteTasksWithClient(tx, userId, ids));
      return { action: 'delete' as const, requested: ids.length, affected };
    }

    const status = dto.status!;
    // Scheduling owns a calendar block and a time window: it has its own route
    // (POST /tasks/:id/schedule) and cannot be set in bulk, where a SCHEDULED
    // task would end up with no slot and no way to unschedule it.
    if (status === 'SCHEDULED') {
      throw AppError.validation('Scheduling needs a calendar block: use POST /tasks/:id/schedule instead of a bulk status change');
    }
    // Per-task actual duration is not invented here — one task at a time still
    // is the only place that measures it.
    const { affected, transitions } = await this.prisma.$transaction((tx) =>
      transitionLifecycle(tx, userId, ids, status as LifecycleStatus),
    );
    this.publishTransitions(userId, transitions);
    return { action: 'status' as const, status, requested: ids.length, affected };
  }

  /** Domain events publish only after the transaction committed. */
  private publishTransitions(userId: string, transitions: LifecycleTransition[]) {
    for (const transition of transitions) {
      // A RESUMED event is a continuation of the open attempt, not a new start.
      const type = transition.kind === 'COMPLETED' ? 'task.completed' : transition.kind === 'STARTED' ? 'task.started' : null;
      if (!type) continue;
      this.bus.emit({
        type,
        userId,
        payload: {
          task_id: transition.task_id,
          title: transition.title,
          previous_status: transition.from,
          status: transition.to,
        },
        timestamp: new Date(),
      });
    }
  }

  async remove(userId: string, id: string) {
    const affected = await this.prisma.$transaction((tx) => this.deleteTasksWithClient(tx, userId, [id]));
    if (affected === 0) throw AppError.notFound('Task', id);
    return { deleted: true };
  }

  async complete(userId: string, id: string, actualDuration?: number) {
    const transitions = await this.prisma.$transaction(async (tx) => {
      const task = await tx.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', id);
      if (task.status === 'CANCELED' || task.status === 'ARCHIVED') {
        throw AppError.validation(`A ${task.status} task cannot be completed; reopen it first`);
      }
      // F04: record actual duration when the user completes a started task.
      const minutes = actualDuration ?? task.actual_duration_minutes ?? this.minutesSince(task.updated_at);
      const result = await transitionLifecycle(tx, userId, [id], 'COMPLETED', {
        data: () => ({ actual_duration_minutes: minutes }),
      });
      return result.transitions;
    });
    this.publishTransitions(userId, transitions);
    return this.get(userId, id);
  }

  async start(userId: string, id: string) {
    const transitions = await this.prisma.$transaction(async (tx) => {
      const task = await tx.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', id);
      // A terminal task must be reopened before it can be started. A SCHEDULED
      // task is actionable work that owns a time block, so it starts like any
      // other open task (the list and the next-action card both offer the button).
      if (task.status === 'COMPLETED' || task.status === 'CANCELED' || task.status === 'ARCHIVED') {
        throw AppError.validation(`A ${task.status} task cannot be started; reopen it first`);
      }
      // Already IN_PROGRESS is idempotent: no second STARTED event.
      const result = await transitionLifecycle(tx, userId, [id], 'IN_PROGRESS');
      return result.transitions;
    });
    this.publishTransitions(userId, transitions);
    return this.get(userId, id);
  }

  /**
   * A task is scheduled one of two ways: a due date (`due_date`, "موعد") or a
   * calendar block with a start and an end (this endpoint, "شروع و پایان").
   *
   * Scheduling an already-scheduled task moves its block instead of stacking a
   * second one: same calendar → the linked entry is updated in place; a different
   * calendar → the old entry is deleted and a new one created there.
   *
   * Atomicity: the task row is locked first and everything — the block, its
   * back-pointer, the old block's removal, the slot and the status move — runs in
   * one transaction. A failure at any step leaves no orphan block and no slot
   * pointing at a block that does not exist.
   */
  async schedule(userId: string, id: string, dto: z.infer<typeof ScheduleTaskSchema>) {
    const entryId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${id}::uuid FOR UPDATE`;
      const task = await tx.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', id);

      // Only a block this endpoint created points back at the task; the read is
      // scoped to the caller's calendars inside the same transaction.
      let linked: { id: string; calendar_id: string } | null = null;
      if (task.scheduled_slot_id) {
        const entry = await tx.calendar_entries.findFirst({
          where: { id: task.scheduled_slot_id, calendars: { user_id: userId }, deleted_at: null },
        });
        if (entry && entry.source_entity_type === 'TASK' && entry.source_entity_id === task.id) linked = entry;
      }

      let nextEntryId: string;
      if (linked && linked.calendar_id === dto.calendar_id) {
        await this.calendar.updateEntryWithClient(tx, userId, linked.id, {
          title: task.title,
          start_at: dto.start_at,
          end_at: dto.end_at,
        });
        nextEntryId = linked.id;
      } else {
        if (linked) await this.calendar.deleteEntryWithClient(tx, userId, linked.id);
        const entry = await this.calendar.createEntryWithClient(tx, userId, {
          calendar_id: dto.calendar_id,
          entry_type: 'FLEXIBLE_ACTIVITY',
          title: task.title,
          start_at: dto.start_at,
          end_at: dto.end_at,
          description: task.description ?? undefined,
        });
        // Back-pointer in the same transaction: a block without it is an orphan
        // the task can never find again.
        await tx.calendar_entries.update({
          where: { id: entry.id },
          data: { source_entity_type: 'TASK', source_entity_id: task.id },
        });
        nextEntryId = entry.id;
      }

      const { transitions } = await transitionLifecycle(tx, userId, [id], 'SCHEDULED', {
        data: () => ({ scheduled_slot_id: nextEntryId }),
      });
      if (transitions.length === 0) {
        // Already SCHEDULED (only the block moved): the slot still has to point
        // at the block that now exists.
        await tx.tasks.update({ where: { id }, data: { scheduled_slot_id: nextEntryId } });
      }
      return nextEntryId;
    });
    return { task: await this.get(userId, id), calendar_entry: await this.calendar.getEntry(userId, entryId) };
  }

  /**
   * Take the task out of the calendar: only a block this endpoint created (the
   * entry points back at the task) is deleted; the slot is cleared and a
   * SCHEDULED task returns to READY so it can be given a due date instead.
   *
   * Atomicity: the block delete, the slot clear and the status move run in one
   * transaction under a row lock on the task.
   */
  async unschedule(userId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${id}::uuid FOR UPDATE`;
      const task = await tx.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', id);

      if (task.scheduled_slot_id) {
        const entry = await tx.calendar_entries.findFirst({
          where: { id: task.scheduled_slot_id, calendars: { user_id: userId }, deleted_at: null },
        });
        if (entry && entry.source_entity_type === 'TASK' && entry.source_entity_id === task.id) {
          // The block delete clears this task's slot and returns a SCHEDULED
          // task to READY, inside the same transaction.
          await this.calendar.deleteEntryWithClient(tx, userId, entry.id);
        }
      }
      // Covers the cases the block delete did not: a block the task does not own,
      // or a slot whose entry is already gone.
      await tx.tasks.update({ where: { id }, data: { scheduled_slot_id: null } });
      if (task.status === 'SCHEDULED') {
        await transitionLifecycle(tx, userId, [id], 'READY');
      }
    });
    return this.get(userId, id);
  }

  // ---------- Breakdown (F03) ----------
  async breakdown(
    userId: string,
    id: string,
    dto: { mode?: 'ai_suggested' | 'manual'; subtasks?: Array<{ title: string; estimated_duration_minutes?: number | null }> },
  ) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);

    if (dto.mode === 'ai_suggested') {
      // Deterministic rule-based proposal (MVP: no external AI — ADR-005).
      const total = task.estimated_duration_minutes ?? 60;
      const proposed = proposeSubtasks(task.title, total);
      return { mode: 'ai_suggested', requires_confirmation: true, proposed_subtasks: proposed };
    }

    const items = dto.subtasks ?? [];
    if (!items.length) throw AppError.validation('subtasks[] is required for manual mode');
    const created = await this.prisma.$transaction(async (tx) => {
      const out: tasks[] = [];
      for (const s of items) {
        out.push(
          await tx.tasks.create({
            data: {
              user_id: userId,
              parent_task_id: id,
              title: s.title,
              estimated_duration_minutes: s.estimated_duration_minutes ?? null,
              status: 'INBOX',
              context: task.context,
              energy_level: task.energy_level,
            },
          }),
        );
      }
      return out;
    });
    return { mode: 'manual', subtasks: created };
  }

  // ---------- Subtasks & steps ----------
  async subtasks(userId: string, id: string) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    const rows = await this.prisma.tasks.findMany({
      where: { parent_task_id: id, deleted_at: null },
      orderBy: { created_at: 'asc' },
      // Without this include `hydrate` saw no steps and reported 0/N progress
      // for every subtask.
      include: { task_progress_steps: { orderBy: { step_number: 'asc' } } },
    });
    return this.hydrate(userId, rows);
  }

  async addProgressStep(userId: string, id: string, title: string) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    const last = await this.prisma.task_progress_steps.findFirst({ where: { task_id: id }, orderBy: { step_number: 'desc' } });
    return this.prisma.task_progress_steps.create({ data: { task_id: id, step_number: (last?.step_number ?? 0) + 1, title } });
  }

  async updateProgressStep(userId: string, taskId: string, stepId: string, isCompleted: boolean) {
    const task = await this.prisma.tasks.findFirst({ where: { id: taskId, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', taskId);
    const step = await this.prisma.task_progress_steps.findFirst({ where: { id: stepId, task_id: taskId } });
    if (!step) throw AppError.notFound('ProgressStep', stepId);
    return this.prisma.task_progress_steps.update({
      where: { id: stepId },
      data: { is_completed: isCompleted, completed_at: isCompleted ? new Date() : null },
    });
  }

  // ---------- Next actions / quick wins (F09, F13) ----------
  /**
   * Delegates to the adaptive ranking engine (P2.1). The response keeps every
   * field the previous implementation returned and only adds new ones.
   */
  async nextActions(userId: string, q: Record<string, string | undefined>) {
    return this.ranking.nextActions(userId, q);
  }

  async quickWins(userId: string) {
    const rows = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        status: { in: ['INBOX', 'READY'] },
        estimated_duration_minutes: { lte: 2 },
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    return { count: rows.length, quick_wins: rows };
  }

  // ---------- Initiation assist (F08) ----------
  /**
   * One canonical resolver is shared by start and continue assist. A real
   * progress step always wins; generated micro-start copy is explicitly marked
   * as a proposal and is never persisted until the user confirms it.
   */
  private resolveAssistAction(steps: Array<{ id: string; title: string; is_completed: boolean }>, estimatedDurationMinutes: number | null) {
    const next = steps.find((step) => !step.is_completed);
    if (next) {
      return {
        state: 'ready' as const,
        action: {
          kind: 'progress_step' as const,
          source: 'existing_step' as const,
          progress_step_id: next.id,
          title: next.title,
          estimated_minutes: Math.min(10, estimatedDurationMinutes ?? 10),
          requires_confirmation: false,
        },
      };
    }
    if (steps.length > 0) return { state: 'all_complete' as const, action: null };
    return {
      state: 'ready' as const,
      action: {
        kind: 'micro_start' as const,
        source: 'suggested_micro_start' as const,
        progress_step_id: null,
        title: 'Open the relevant material and identify the first concrete action.',
        estimated_minutes: 5,
        requires_confirmation: true,
      },
    };
  }

  async startAssist(userId: string, id: string) {
    const task = await this.get(userId, id);
    return {
      task_id: task.id,
      ...this.resolveAssistAction(task.progress_steps ?? [], task.estimated_duration_minutes),
    };
  }

  async continueAssist(userId: string, id: string) {
    const task = await this.get(userId, id);
    const steps = task.progress_steps ?? [];
    const lastCompleted = [...steps].reverse().find((step) => step.is_completed);
    const resolved = this.resolveAssistAction(steps, task.estimated_duration_minutes);
    const latestStart = await this.prisma.task_execution_events.findFirst({
      where: { task_id: id, user_id: userId, kind: { in: ['STARTED', 'RESUMED'] } },
      orderBy: { occurred_at: 'desc' },
    });
    const activeStepId = typeof latestStart?.note === 'string' && latestStart.note.startsWith('progress_step:')
      ? latestStart.note.slice('progress_step:'.length)
      : null;
    const activeStep = activeStepId ? steps.find((step) => step.id === activeStepId && !step.is_completed) : null;
    const remaining = task.estimated_duration_minutes
      ? Math.max(5, task.estimated_duration_minutes - (task.actual_duration_minutes ?? 0))
      : null;
    return {
      task_id: task.id,
      state: resolved.state,
      last_completed_step: lastCompleted?.title ?? null,
      next_action: activeStep
        ? {
            kind: 'progress_step' as const,
            source: 'existing_step' as const,
            progress_step_id: activeStep.id,
            title: activeStep.title,
            estimated_minutes: Math.min(10, task.estimated_duration_minutes ?? 10),
            requires_confirmation: false,
          }
        : resolved.action,
      estimated_remaining_minutes: remaining,
    };
  }

  /**
   * Explicitly accept an assist suggestion and start/resume the task. The
   * event note records the selected step id so a later Continue Assist can
   * return to the same incomplete step after an interruption.
   *
   * Atomicity: the status transition, the optional micro-start step and the
   * execution event are three writes that must stand or fall together — a step
   * without a matching start/resume record is exactly the kind of half-state
   * that breaks recovery flows. They run in one transaction, in this order:
   *
   *   1. guarded status transition (`updateMany` matching the status this
   *      transaction read) — two concurrent starts cannot both win; the loser
   *      matches zero rows, throws and rolls back with nothing persisted;
   *   2. resume guard — the transition above cannot tell IN_PROGRESS from
   *      IN_PROGRESS, so a resume is guarded by the execution history: a task
   *      already running on the same step is refused with 409 instead of
   *      recording a second RESUMED event. A row lock taken first serializes
   *      two racing resumes so the second one sees the first one's event;
   *   3. micro-start step creation — `uk_step_number` is the backstop if a
   *      concurrent transaction slipped past the guard (P2002 → 409);
   *   4. execution event insert — the failure-injection point the rollback
   *      test aims at: everything before it must undo.
   *
   * `task.started` publishes only after the transaction commits.
   */
  async startFromAssist(userId: string, id: string, input: z.infer<typeof AssistStartSchema>) {
    const { started_step_id, transitions } = await this.prisma.$transaction(async (tx) => {
      // Serialize assist starts on the same task before reading its steps: the
      // transition itself is guarded by transitionLifecycle, but the step the
      // suggestion names must be the one the previous request left behind.
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.tasks.findFirst({
        where: { id, user_id: userId, deleted_at: null },
        include: { task_progress_steps: { orderBy: { step_number: 'asc' } } },
      });
      if (!row) throw AppError.notFound('Task', id);
      if (['BLOCKED', 'COMPLETED', 'CANCELED', 'ARCHIVED'].includes(row.status)) {
        throw AppError.validation('This task cannot be started until its status is actionable');
      }
      const resolved = this.resolveAssistAction(row.task_progress_steps, row.estimated_duration_minutes);
      if (resolved.state === 'all_complete' || !resolved.action) {
        throw AppError.validation('All progress steps are already complete');
      }

      let stepId: string | null = resolved.action.progress_step_id;
      if (input.progress_step_id) {
        if (resolved.action.kind !== 'progress_step' || input.progress_step_id !== resolved.action.progress_step_id) {
          throw AppError.validation('The suggested step changed; reload the task and try again');
        }
      } else {
        if (!input.confirm_micro_start || resolved.action.kind !== 'micro_start') {
          throw AppError.validation('Confirm the suggested micro-start before saving it');
        }
      }

      // The transition is the shared lifecycle one: guarded `updateMany` matching
      // the status this transaction read, `RESUMED` when the task is already
      // IN_PROGRESS, and the execution event in the same transaction. The step is
      // created between the write and the event so the event can name it, and
      // `uk_step_number` stays the backstop if a concurrent transaction slipped
      // past the lock (P2002 → 409 below).
      const result = await transitionLifecycle(tx, userId, [id], 'IN_PROGRESS', {
        resume: true,
        before: async () => {
          // A resume is only a resume when the task is not already running on
          // this step: the state transition cannot tell IN_PROGRESS from
          // IN_PROGRESS, so the execution history is the guard. PAUSED (or no
          // history at all, for a task started outside assist) allows it; a
          // STARTED/RESUMED for the same step means another request already
          // resumed it.
          if (row.status !== 'IN_PROGRESS') return;
          const latest = await tx.task_execution_events.findFirst({
            where: { task_id: id },
            orderBy: { occurred_at: 'desc' },
          });
          const note = stepId ? `progress_step:${stepId}` : null;
          if (latest && (latest.kind === 'STARTED' || latest.kind === 'RESUMED') && (latest.note ?? null) === note) {
            throw AppError.conflict('This task is already running on this step; reload it and try again');
          }
        },
        after: async () => {
          if (!stepId) {
            const last = await tx.task_progress_steps.findFirst({
              where: { task_id: id },
              orderBy: { step_number: 'desc' },
            });
            const created = await tx.task_progress_steps.create({
              data: {
                task_id: id,
                step_number: (last?.step_number ?? 0) + 1,
                title: resolved.action!.title,
              },
            });
            stepId = created.id;
          }
          return stepId ? `progress_step:${stepId}` : null;
        },
      });
      if (result.transitions.length === 0) {
        // The guarded transition matched zero rows: another action moved the task.
        throw AppError.conflict('The task was just started by another action; reload it and try again');
      }
      return { started_step_id: stepId, transitions: result.transitions };
    }).catch((error) => {
      // A unique violation here means a concurrent start created the same
      // micro-start step (both transactions read the same last step number).
      // Surface it as the same 409 the guarded transition produces instead of
      // a raw Prisma 500.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppError.conflict('The task was just started by another action; reload it and try again');
      }
      throw error;
    });

    // `task.started` publishes only after the transaction committed, and only
    // for a real start (a resume of an IN_PROGRESS task is not a new start).
    this.publishTransitions(userId, transitions);
    return { task: await this.get(userId, id), started_step_id };
  }
}

/**
 * Rows that come after the cursor under
 * (system_ranking desc nulls last, created_at desc, id desc).
 */
function afterTaskCursor(cursor: { rank: string | null; created_at: string; id: string }): Prisma.tasksWhereInput {
  const created = new Date(cursor.created_at);
  // Postgres timestamps carry microseconds, a JS Date (and Prisma's DateTime)
  // only milliseconds: comparing `created_at = created` misses every row whose
  // real value is created + 0.4ms. So "same instant" means the whole
  // millisecond bucket, and the id breaks the tie inside it.
  const sameBucket = { gte: created, lt: new Date(created.getTime() + 1) };
  if (cursor.rank === null) {
    return {
      OR: [
        { system_ranking: null, created_at: { lt: created } },
        { system_ranking: null, created_at: sameBucket, id: { lt: cursor.id } },
      ],
    };
  }
  const rank = new Prisma.Decimal(cursor.rank);
  return {
    OR: [
      { system_ranking: { lt: rank } },
      { system_ranking: rank, created_at: { lt: created } },
      { system_ranking: rank, created_at: sameBucket, id: { lt: cursor.id } },
      { system_ranking: null },
    ],
  };
}
