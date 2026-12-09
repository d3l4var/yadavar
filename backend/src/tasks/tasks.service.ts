import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { LabelsService } from '../labels/labels.service';
import { CalendarService } from '../calendar/calendar.service';
import { resolveLimit } from '../common/pagination';
import { executionReadiness, proposeSubtasks, systemRanking } from './task-scoring';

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

export const ScheduleTaskSchema = z.object({
  calendar_id: z.string().uuid(),
  start_at: z.coerce.date(),
  end_at: z.coerce.date(),
});

export const BreakdownSchema = z.object({
  mode: z.enum(['manual', 'ai_suggested']),
  subtasks: z.array(z.object({ title: z.string().trim().min(1), estimated_duration_minutes: z.number().int().positive().optional() })).optional(),
});

export const ProgressStepCreateSchema = z.object({ title: z.string().trim().min(1).max(500) });
export const ProgressStepUpdateSchema = z.object({ is_completed: z.boolean() });

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelsService,
    private readonly calendar: CalendarService,
  ) {}

  // ---------- Read ----------
  async list(userId: string, q: Record<string, string | undefined>) {
    const rows = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        ...(q.status ? { status: q.status as any } : {}),
        ...(q.context ? { context: q.context } : {}),
        ...(q.parent_task_id ? { parent_task_id: q.parent_task_id } : {}),
        ...(q.energy_level ? { energy_level: q.energy_level as any } : {}),
        ...(q.due_before ? { due_date: { lte: new Date(q.due_before) } } : {}),
        ...(q.due_after ? { due_date: { gte: new Date(q.due_after) } } : {}),
        ...(q.is_quick_win === 'true' ? { estimated_duration_minutes: { lte: 2 } } : {}),
        ...(q.label_id ? { label_relations: { some: { label_id: q.label_id, entity_type: 'TASK' } } } : {}),
      },
      orderBy: [{ system_ranking: 'desc' }, { created_at: 'desc' }],
      take: resolveLimit(q),
      include: { task_progress_steps: { orderBy: { step_number: 'asc' } } },
    });
    return this.hydrate(userId, rows);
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
  private async resolveBlockId(userId: string, dto: any): Promise<string | null> {
    if (dto.block_id !== undefined) return dto.block_id ?? null;
    const at: Date | null | undefined = dto.due_date ?? dto.preferred_time_window_start ?? null;
    const block = await this.calendar.resolveBlockFor(userId, at);
    return block?.id ?? null;
  }

  private async hydrate(userId: string, rows: any[]) {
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
        completed_steps: steps.filter((s: any) => s.is_completed).length,
        total_steps: steps.length,
      };
    });
  }

  // ---------- Write ----------
  async create(userId: string, dto: any) {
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
    return this.get(userId, task.id);
  }

  async update(userId: string, id: string, dto: any) {
    const current = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!current) throw AppError.notFound('Task', id);

    const status = dto.status ?? current.status;
    const completedAt =
      status === 'COMPLETED' ? current.completed_at ?? new Date() : null;
    if (status === 'COMPLETED' && current.status !== 'COMPLETED' && !current.actual_duration_minutes) {
      // F04: record actual duration when the user completes a started task.
      dto.actual_duration_minutes = dto.actual_duration_minutes ?? this.minutesSince(current.updated_at);
    }

    // Block membership: an explicit block_id wins; otherwise re-resolve when the
    // task's time moved, so editing the time re-files the task under the right block.
    const timeChanged = dto.due_date !== undefined || dto.preferred_time_window_start !== undefined;
    const nextBlockId =
      dto.block_id !== undefined || dto.scheduled_slot_id !== undefined
        ? (dto.block_id ?? dto.scheduled_slot_id ?? null)
        : timeChanged
          ? await this.resolveBlockId(userId, { ...dto, due_date: dto.due_date ?? current.due_date })
          : undefined;

    const updated = await this.prisma.tasks.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.status !== undefined ? { status: dto.status, completed_at: completedAt } : {}),
        ...(dto.user_priority !== undefined ? { user_priority: dto.user_priority } : {}),
        ...(dto.estimated_duration_minutes !== undefined ? { estimated_duration_minutes: dto.estimated_duration_minutes } : {}),
        ...(dto.actual_duration_minutes !== undefined ? { actual_duration_minutes: dto.actual_duration_minutes } : {}),
        ...(dto.due_date !== undefined ? { due_date: dto.due_date } : {}),
        ...(dto.energy_level !== undefined ? { energy_level: dto.energy_level } : {}),
        ...(dto.context !== undefined ? { context: dto.context } : {}),
        ...(nextBlockId !== undefined ? { scheduled_slot_id: nextBlockId } : {}),
        system_ranking: systemRanking({
          user_priority: dto.user_priority ?? current.user_priority,
          due_date: dto.due_date ?? current.due_date,
          estimated_duration_minutes: dto.estimated_duration_minutes ?? current.estimated_duration_minutes,
        }),
        execution_readiness: executionReadiness({
          user_priority: dto.user_priority ?? current.user_priority,
          due_date: dto.due_date ?? current.due_date,
          estimated_duration_minutes: dto.estimated_duration_minutes ?? current.estimated_duration_minutes,
        }),
      },
    });
    await this.labels.replaceMany(userId, dto.label_ids, 'TASK', id);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    await this.prisma.tasks.update({ where: { id }, data: { deleted_at: new Date() } });
    return { deleted: true };
  }

  async complete(userId: string, id: string, actualDuration?: number) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    return this.update(userId, id, {
      status: 'COMPLETED',
      actual_duration_minutes: actualDuration ?? task.actual_duration_minutes ?? this.minutesSince(task.updated_at),
    });
  }

  async start(userId: string, id: string) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    return this.update(userId, id, { status: 'IN_PROGRESS' });
  }

  async schedule(userId: string, id: string, dto: any) {
    const task = await this.prisma.tasks.findFirst({ where: { id, user_id: userId, deleted_at: null } });
    if (!task) throw AppError.notFound('Task', id);
    const entry = await this.calendar.createEntry(userId, {
      calendar_id: dto.calendar_id,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: task.title,
      start_at: dto.start_at,
      end_at: dto.end_at,
      description: task.description ?? undefined,
    });
    await this.prisma.calendar_entries.update({
      where: { id: entry.id },
      data: { source_entity_type: 'TASK', source_entity_id: task.id },
    });
    const updated = await this.prisma.tasks.update({ where: { id }, data: { scheduled_slot_id: entry.id, status: 'SCHEDULED' } });
    return { task: await this.get(userId, updated.id), calendar_entry: await this.calendar.getEntry(userId, entry.id) };
  }

  // ---------- Breakdown (F03) ----------
  async breakdown(userId: string, id: string, dto: any) {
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
      const out: any[] = [];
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
    const rows = await this.prisma.tasks.findMany({ where: { parent_task_id: id, deleted_at: null }, orderBy: { created_at: 'asc' } });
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
  async nextActions(userId: string, q: Record<string, string | undefined>) {
    const rows = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        status: { in: ['READY', 'INBOX'] },
        ...(q.context ? { context: q.context } : {}),
        ...(q.energy_level ? { energy_level: q.energy_level as any } : {}),
      },
      orderBy: [{ system_ranking: 'desc' }, { due_date: 'asc' }],
      take: Math.min(resolveLimit(q, 10), 50),
    });
    return {
      context: q.context ?? null,
      energy_level: q.energy_level ?? null,
      next_actions: rows.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        context: t.context,
        energy_level: t.energy_level,
        estimated_duration_minutes: t.estimated_duration_minutes,
        due_date: t.due_date,
        execution_readiness: t.execution_readiness,
        system_ranking: t.system_ranking,
      })),
    };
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
  async startAssist(userId: string, id: string) {
    const task = await this.get(userId, id);
    const firstStep = task.progress_steps?.[0]?.title;
    return {
      task_id: task.id,
      first_step: firstStep ?? `فقط شروع کن: ${task.title} را باز کن و ۵ دقیقه روی آن بمان`,
      smaller_version: `نسخه کوچک‌تر: فقط اولین بخش «${task.title}» را انجام بده`,
      estimated_first_step_minutes: Math.min(10, task.estimated_duration_minutes ?? 10),
    };
  }

  async continueAssist(userId: string, id: string) {
    const task = await this.get(userId, id);
    const steps = task.progress_steps ?? [];
    const lastCompleted = [...steps].reverse().find((s: any) => s.is_completed);
    const next = steps.find((s: any) => !s.is_completed);
    const remaining = task.estimated_duration_minutes
      ? Math.max(5, task.estimated_duration_minutes - (task.actual_duration_minutes ?? 0))
      : null;
    return {
      task_id: task.id,
      last_completed_step: lastCompleted?.title ?? null,
      next_step: next?.title ?? `ادامه بده: ${task.title}`,
      estimated_remaining_minutes: remaining,
    };
  }
}
