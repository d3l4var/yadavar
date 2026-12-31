import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type tasks } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { ReentryService } from './reentry.service';
import { AppError } from '../common/http/app-error';
import { transitionLifecycle } from '../tasks/task-lifecycle';
import { decideChangeSetStatus, effectiveAutonomy, type AutonomyLevel } from './autonomy';
import { detectDisruptions, freeWindows } from './disruption';
import { averageEnergy, buildWeeklyNarrative, type WeeklyStats } from './weekly-summary';
import { applyEstimate, estimateModel } from './estimates';
import { activeMethod, METHOD_PRECEDENCE, shapePlan, type MethodChoice, type MethodType } from './methods';
import { comparePlans } from './compare';
import { buildPatterns } from './patterns';
import { RankingService } from '../ranking/ranking.service';
import { localParts, minutesOf, parseWorkingHours, timeCapacity, wallClockToUtc } from '../ranking/capacity';
import { TasksService } from '../tasks/tasks.service';
import { AiAuditService } from '../ai/audit.service';

export const GenerateChangeSetSchema = z.object({
  trigger_type: z.enum(['DELAY', 'CANCEL', 'RESCHEDULE', 'CAPACITY_CHANGE', 'USER_REQUEST']),
  context: z
    .object({
      delayed_entry_id: z.string().uuid().optional(),
      delay_minutes: z.number().int().positive().optional(),
      energy_level: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
      days_ahead: z.number().int().min(1).max(31).optional(),
    })
    .optional(),
});

export const ApproveChangeSetSchema = z.object({ approved_changes: z.array(z.string().uuid()).optional() });

/** C-008 — which methods to compare; omitted means the profile's enabled ones. */
export const ComparePlansSchema = z.object({
  methods: z
    .array(z.enum(['TIME_BLOCKING', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED', 'FLEXIBLE']))
    .min(1)
    .max(6)
    .optional(),
});

export const DailyReviewDecisionsSchema = z.object({
  decisions: z
    .array(
      z.object({
        task_id: z.string().uuid(),
        action: z.enum(['keep', 'postpone', 'drop', 'breakdown']),
      }),
    )
    .min(1)
    .max(100),
});

export type GenerateChangeSetDto = z.infer<typeof GenerateChangeSetSchema>;
export type DailyReviewDecisionsDto = z.infer<typeof DailyReviewDecisionsSchema>;

/**
 * One proposed move, before it becomes a `change_set_items` row.
 *
 * Typed rather than `any` because `decideChangeSetStatus` reads `autonomy` off
 * these objects: a typo in the field name used to compile and silently produce a
 * PENDING_USER change set for every plan.
 */
interface ProposedChange {
  change_type: 'MOVE';
  target_entity_type: 'CALENDAR_ENTRY';
  target_entity_id: string;
  from_state: { start_at: string; end_at: string };
  to_state: { start_at: string; end_at: string };
  reason: string;
  confidence: number;
  impact_level: 'LOW' | 'MEDIUM' | 'HIGH';
  autonomy: AutonomyLevel;
}

/** A stored state blob: `{ start_at, end_at }` as ISO strings. */
interface EntryState {
  start_at?: string;
  end_at?: string;
}

const asEntryState = (value: Prisma.JsonValue | null | undefined): EntryState =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as EntryState) : {};

@Injectable()
export class PlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly ranking: RankingService,
    private readonly audit: AiAuditService,
    private readonly reentryService: ReentryService,
  ) {}

  /** A-010 — re-entry after quiet days: the Today page's gentle door back in. */
  reentry(userId: string) {
    return this.reentryService.report(userId);
  }

  // ---------- Change Set generation ----------
  async generateChangeSet(userId: string, dto: GenerateChangeSetDto) {
    const ctx = dto.context ?? {};
    const delayMinutes = ctx.delay_minutes ?? 60;
    const daysAhead = ctx.days_ahead ?? 7;
    const profile = await this.prisma.planning_profiles.findFirst({
      where: { user_id: userId, is_active: true },
      include: { autonomy_policies: true },
    });
    const policy = (changeType: string) =>
      profile?.autonomy_policies.find((p) => p.change_type === changeType)?.autonomy_level ?? 'USER_APPROVAL';

    const now = new Date();
    const horizon = new Date(now.getTime() + daysAhead * 24 * 36e5);
    const candidates = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        entry_type: 'FLEXIBLE_ACTIVITY',
        start_at: { gte: now, lte: horizon },
        ...(ctx.delayed_entry_id ? { id: { not: ctx.delayed_entry_id } } : {}),
      },
      orderBy: { start_at: 'asc' },
      take: 10,
    });

    const items: ProposedChange[] = [];
    for (const entry of candidates) {
      const level = policy('FLOATING_MOVE');
      if (level === 'FORBIDDEN') continue;
      const newStart = new Date(entry.start_at.getTime() + delayMinutes * 60000);
      const newEnd = new Date(entry.end_at.getTime() + delayMinutes * 60000);
      const conflict = await this.prisma.calendar_entries.findFirst({
        where: {
          calendar_id: entry.calendar_id,
          deleted_at: null,
          id: { not: entry.id },
          start_at: { lt: newEnd },
          end_at: { gt: newStart },
        },
      });
      const confidence = conflict ? 0.55 : 0.9;
      const impactLevel: 'LOW' | 'MEDIUM' | 'HIGH' = conflict ? 'MEDIUM' : 'LOW';
      items.push({
        change_type: 'MOVE',
        target_entity_type: 'CALENDAR_ENTRY',
        target_entity_id: entry.id,
        from_state: { start_at: entry.start_at.toISOString(), end_at: entry.end_at.toISOString() },
        to_state: { start_at: newStart.toISOString(), end_at: newEnd.toISOString() },
        reason: conflict
          ? `تأخیر ${delayMinutes} دقیقه‌ای؛ جابه‌جایی با «${conflict.title}» هم‌پوشانی دارد و نیاز به بررسی دارد`
          : `تأخیر ${delayMinutes} دقیقه‌ای شناسایی شد؛ فعالیت شناور «${entry.title}» جابه‌جا می‌شود`,
        confidence,
        impact_level: impactLevel,
        // A conflicting or low-confidence move is never automatic, whatever the policy says.
        autonomy: effectiveAutonomy({ autonomy: level, hasConflict: !!conflict, confidence, impact: impactLevel }),
      });
      if (items.length >= 5) break;
    }

    const status = decideChangeSetStatus(items.map((i) => i.autonomy));

    const changeSet = await this.prisma.change_sets.create({
      data: {
        user_id: userId,
        trigger_type: dto.trigger_type,
        status,
        impact_analysis: {
          affected_entities: items.map((i) => ({ type: i.target_entity_type, id: i.target_entity_id })),
          side_effects: items.filter((i) => i.impact_level !== 'LOW').map((i) => i.reason),
          delay_minutes: delayMinutes,
        },
        change_set_items: {
          create: items.map((i) => ({
            change_type: i.change_type,
            target_entity_type: i.target_entity_type,
            target_entity_id: i.target_entity_id,
            from_state: i.from_state,
            to_state: i.to_state,
            reason: i.reason,
            confidence: i.confidence,
            impact_level: i.impact_level,
          })),
        },
      },
      include: { change_set_items: true },
    });
    return this.serialize(changeSet);
  }

  async getChangeSet(userId: string, id: string) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId }, include: { change_set_items: true } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    return this.serialize(cs);
  }

  async listChangeSets(userId: string, status?: string) {
    const rows = await this.prisma.change_sets.findMany({
      where: { user_id: userId, ...(status ? { status: status as Prisma.change_setsWhereInput['status'] } : {}) },
      include: { change_set_items: true },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    return rows.map((r) => this.serialize(r));
  }

  // ---------- Decisions ----------
  async approve(userId: string, id: string, approvedChanges?: string[]) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId }, include: { change_set_items: true } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    if (cs.status === 'APPLIED') throw new AppError('CONFLICT_STATUS', 'Change set already applied', 409);
    if (cs.status === 'REJECTED') throw new AppError('CONFLICT_STATUS', 'Change set was rejected', 409);

    const selected = cs.change_set_items.filter((i) => !approvedChanges?.length || approvedChanges.includes(i.id));
    if (!selected.length) throw AppError.validation('No changes selected for approval');

    await this.prisma.$transaction(async (tx) => {
      // Atomic claim: only one concurrent request may move the set to APPLIED.
      // If another request already decided it, this updates 0 rows and we abort
      // (rolling back the whole transaction).
      const claim = await tx.change_sets.updateMany({
        where: { id, user_id: userId, status: { in: ['PROPOSED', 'PENDING_USER', 'AUTO_APPROVED'] } },
        data: { status: 'APPLIED', decided_at: new Date(), applied_at: new Date() },
      });
      if (claim.count === 0) {
        throw new AppError('CONFLICT_STATUS', 'Change set was already decided by another request', 409);
      }

      for (const item of selected) {
        // P2.3 recovery items point at tasks: the plan is expressed as a
        // preferred window, and the block membership is resolved from it.
        if (item.target_entity_type === 'TASK') {
          const task = await tx.tasks.findFirst({
            where: { id: item.target_entity_id, user_id: userId, deleted_at: null },
          });
          if (!task) continue;
          const from = item.from_state as { scheduled_slot_id?: string | null } | null;
          if (from && 'scheduled_slot_id' in from && (from.scheduled_slot_id ?? null) !== (task.scheduled_slot_id ?? null)) {
            throw AppError.conflictTime('Task changed after the change set was proposed', {
              task_id: task.id,
              change_set_id: cs.id,
            });
          }
          const to = item.to_state as { preferred_time_window_start: string; preferred_time_window_end: string };
          const start = new Date(to.preferred_time_window_start);
          const end = new Date(to.preferred_time_window_end);
          const block = await tx.calendar_entries.findFirst({
            where: {
              calendars: { user_id: userId },
              deleted_at: null,
              start_at: { lte: start },
              end_at: { gte: end },
            },
            select: { id: true },
          });
          await tx.tasks.update({
            where: { id: task.id },
            data: {
              preferred_time_window_start: start,
              preferred_time_window_end: end,
              scheduled_slot_id: block?.id ?? null,
            },
          });
          continue;
        }
        if (item.target_entity_type !== 'CALENDAR_ENTRY') continue;
        const entry = await tx.calendar_entries.findUnique({ where: { id: item.target_entity_id } });
        if (!entry || entry.deleted_at) continue;
        const from = asEntryState(item.from_state);
        // Optimistic concurrency: refuse to apply a proposal over a newer edit.
        if (from.start_at && new Date(from.start_at).getTime() !== entry.start_at.getTime()) {
          throw AppError.conflictTime('Calendar entry changed after the change set was proposed', {
            entry_id: entry.id,
            change_set_id: cs.id,
          });
        }
        const to = asEntryState(item.to_state);
        // A proposal without both ends cannot be applied; skip it rather than
        // writing an Invalid Date into the calendar.
        if (!to.start_at || !to.end_at) continue;
        const updated = await tx.calendar_entries.update({
          where: { id: entry.id },
          data: {
            start_at: new Date(to.start_at),
            end_at: new Date(to.end_at),
            origin: 'planning_engine',
          },
        });
        await tx.schedule_history.create({
          data: {
            calendar_entry_id: entry.id,
            change_set_id: cs.id,
            action: 'MOVE',
            previous_state: item.from_state as Prisma.InputJsonValue,
            new_state: item.to_state as Prisma.InputJsonValue,
            origin: 'planning_engine',
          },
        });
        // An event whose block the planner moved must show the new slot, not
        // the time it had before the change set was applied.
        await tx.events.updateMany({
          where: { calendar_entry_id: entry.id },
          data: { start_at: new Date(to.start_at), end_at: new Date(to.end_at) },
        });
        void updated;
      }
    });

    // Layer three: the plan wrote to the user's calendar, so the write is on the
    // record — one row per entity that actually moved, with the autonomy level
    // that allowed it.
    for (const item of selected) {
      await this.audit.record({
        user_id: userId,
        actor_type: 'PLANNING',
        action: 'WRITE',
        target_entity: item.target_entity_type.toLowerCase(),
        target_id: item.target_entity_id,
        autonomy_level: 'USER_APPROVAL',
        reason: `Change Set ${id} approved by user`,
        metadata: { change_set_id: id, change_type: item.change_type },
      });
    }

    return this.getChangeSet(userId, id);
  }

  async reject(userId: string, id: string) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    // A conditional claim, like approve: rejecting an already applied or
    // rejected set must not rewrite its history. Without the status predicate
    // an APPLIED plan could be flipped to REJECTED and lose its record.
    const claim = await this.prisma.change_sets.updateMany({
      where: { id, user_id: userId, status: { in: ['PROPOSED', 'PENDING_USER', 'AUTO_APPROVED'] } },
      data: { status: 'REJECTED', decided_at: new Date() },
    });
    if (claim.count === 0) {
      throw new AppError('CONFLICT_STATUS', 'Change set was already decided', 409);
    }
    return { id, status: 'REJECTED' };
  }

  async applyAuto(userId: string, id: string) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    if (cs.status !== 'AUTO_APPROVED') {
      throw AppError.changeSetPending('Only AUTO_APPROVED change sets can be applied automatically', { status: cs.status });
    }
    return this.approve(userId, id);
  }

  async undo(userId: string, id: string) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId }, include: { change_set_items: true } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    if (cs.status !== 'APPLIED') throw new AppError('CONFLICT_STATUS', 'Only applied change sets can be undone', 409);
    const impact = (cs.impact_analysis ?? {}) as Record<string, unknown>;
    if (impact.undone) {
      throw new AppError('CONFLICT_STATUS', 'Change set has already been undone', 409);
    }

    await this.prisma.$transaction(async (tx) => {
      // Atomic claim on the "undone" flag: two concurrent undos cannot both win.
      const claimed = await tx.$executeRaw`
        UPDATE change_sets
           SET impact_analysis = jsonb_set(coalesce(impact_analysis, '{}'::jsonb), '{undone}', 'true'::jsonb)
         WHERE id = ${id}::uuid
           AND user_id = ${userId}::uuid
           AND status = 'APPLIED'
           AND coalesce((impact_analysis->>'undone')::boolean, false) = false
      `;
      if (claimed === 0) {
        throw new AppError('CONFLICT_STATUS', 'Change set has already been undone', 409);
      }

      for (const item of cs.change_set_items) {
        if (item.target_entity_type !== 'CALENDAR_ENTRY') continue;
        const entry = await tx.calendar_entries.findUnique({ where: { id: item.target_entity_id } });
        if (!entry || entry.deleted_at) continue;
        const from = asEntryState(item.from_state);
        const to = asEntryState(item.to_state);
        // Never overwrite work the user did after the change set was applied.
        if (to.start_at && new Date(to.start_at).getTime() !== entry.start_at.getTime()) {
          throw AppError.conflictTime('Calendar entry changed after the change set was applied', {
            entry_id: entry.id,
            change_set_id: cs.id,
          });
        }
        if (!from.start_at || !from.end_at) continue;
        await tx.calendar_entries.update({
          where: { id: entry.id },
          data: { start_at: new Date(from.start_at), end_at: new Date(from.end_at), origin: 'automation' },
        });
        await tx.schedule_history.create({
          data: {
            calendar_entry_id: entry.id,
            change_set_id: cs.id,
            action: 'UNDO',
            previous_state: item.to_state as Prisma.InputJsonValue,
            new_state: item.from_state as Prisma.InputJsonValue,
            origin: 'automation',
          },
        });
        // Undo puts the block back; the linked event follows it back too.
        await tx.events.updateMany({
          where: { calendar_entry_id: entry.id },
          data: { start_at: new Date(from.start_at), end_at: new Date(from.end_at) },
        });
      }
      await tx.change_sets.update({
        where: { id },
        data: {
          impact_analysis: { ...impact, undone: true, undone_at: new Date().toISOString() } as Prisma.InputJsonValue,
        },
      });
    });
    return this.getChangeSet(userId, id);
  }

  // ---------- Daily Review (F10) ----------
  // ---------- P2.3 Disruption & recovery ----------

  /**
   * How long this user's work actually takes, relative to their estimates.
   *
   * Read-only and explainable: a single multiplier, the sample count behind it,
   * and an explicit `not_enough_history` state instead of a silent guess.
   */
  async estimates(userId: string, now: Date = new Date()) {
    const since = new Date(now.getTime() - 180 * 24 * 3600 * 1000);
    const rows = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        completed_at: { gte: since },
        actual_duration_minutes: { not: null },
        estimated_duration_minutes: { not: null },
      },
      select: { estimated_duration_minutes: true, actual_duration_minutes: true },
      orderBy: { completed_at: 'desc' },
      take: 500,
    });
    return { model: estimateModel(rows), window_days: 180 };
  }

  /**
   * When this user actually gets things done — counted, never judged.
   *
   * Read-only. The distribution is reported in the user's own timezone, and
   * with too few completions the answer is `not_enough_history`, not a chart
   * built on noise.
   */
  async patterns(userId: string, now: Date = new Date()) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timeZone = user?.timezone || 'UTC';
    const since = new Date(now.getTime() - 180 * 24 * 3600 * 1000);

    const tasks = await this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        OR: [{ completed_at: { gte: since } }, { created_at: { gte: since } }],
      },
      select: { id: true, created_at: true, completed_at: true },
      orderBy: { created_at: 'desc' },
      take: 500,
    });

    const events = tasks.length
      ? await this.prisma.task_execution_events.findMany({
          where: { user_id: userId, kind: 'STARTED', task_id: { in: tasks.map((task) => task.id) } },
          select: { task_id: true, occurred_at: true },
          orderBy: { occurred_at: 'asc' },
        })
      : [];

    const firstStart = new Map<string, Date>();
    for (const event of events) {
      if (!firstStart.has(event.task_id)) firstStart.set(event.task_id, event.occurred_at);
    }

    return {
      timezone: timeZone,
      window_days: 180,
      ...buildPatterns(
        tasks.map((task) => ({ ...task, started_at: firstStart.get(task.id) ?? null })),
        timeZone,
      ),
    };
  }

  /**
   * What went off-plan today, and how much room is actually left.
   *
   * Detection only reports; it never changes anything. A disruption is
   * information the user can act on, not a failure to be logged.
   */
  async detectDisruptions(userId: string, now: Date = new Date()) {
    const built = await this.ranking.buildContext(userId, now);
    const parts = built.parts;
    const dayStart = new Date(wallClockToUtc(parts, 0));
    const dayEnd = new Date(wallClockToUtc(parts, 24 * 60));

    const [tasks, blocks, started, ruleRow] = await Promise.all([
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null },
        select: { id: true, title: true, status: true, due_date: true, estimated_duration_minutes: true, scheduled_slot_id: true },
        take: 500,
      }),
      this.prisma.calendar_entries.findMany({
        where: { calendars: { user_id: userId }, deleted_at: null, start_at: { lt: dayEnd }, end_at: { gt: dayStart } },
        select: { id: true, title: true, start_at: true, end_at: true, entry_type: true },
      }),
      this.prisma.task_execution_events.findMany({
        where: { user_id: userId, kind: 'STARTED', occurred_at: { gte: dayStart, lte: dayEnd } },
        select: { task_id: true },
      }),
      this.prisma.planning_rules.findMany({
        where: {
          rule_type: { in: ['WORKING_HOURS', 'REST_INCLUDED', 'FREE_TIME_PROTECTED'] },
          planning_profiles: { user_id: userId, is_active: true },
        },
        select: { rule_type: true, rule_value: true },
      }),
    ]);

    const attached = new Map<string, string[]>();
    for (const task of tasks) {
      if (!task.scheduled_slot_id) continue;
      const list = attached.get(task.scheduled_slot_id) ?? [];
      list.push(task.id);
      attached.set(task.scheduled_slot_id, list);
    }

    const ruleValue = (type: string) => ruleRow.find((rule) => rule.rule_type === type)?.rule_value;
    const parsed = parseWorkingHours(ruleValue('WORKING_HOURS'));
    const windows = (parsed?.days?.[parts.dayKey] ?? [])
      .map((window) => {
        const start = minutesOf(window.start);
        const end = minutesOf(window.end);
        if (start === null || end === null) return null;
        return { start: new Date(wallClockToUtc(parts, start)), end: new Date(wallClockToUtc(parts, end)) };
      })
      .filter((window): window is { start: Date; end: Date } => !!window);

    const busy = blocks
      .filter((block) => block.entry_type === 'FIXED_COMMITMENT' || block.entry_type === 'SHARED_COMMITMENT')
      .map((block) => ({ start: block.start_at, end: block.end_at }));

    // REST_INCLUDED and FREE_TIME_PROTECTED were stored and never applied, so
    // the plan promised a break it never reserved. Both are read here.
    const restRule = ruleValue('REST_INCLUDED') as { minutes?: number; after_minutes?: number } | undefined;
    const restMinutes = typeof restRule?.minutes === 'number' ? restRule.minutes : 0;
    const restAfter = typeof restRule?.after_minutes === 'number' ? restRule.after_minutes : undefined;

    const protectedRule = parseWorkingHours(ruleValue('FREE_TIME_PROTECTED'));
    const protectedWindows = (protectedRule?.days?.[parts.dayKey] ?? [])
      .map((window) => {
        const start = minutesOf(window.start);
        const end = minutesOf(window.end);
        if (start === null || end === null) return null;
        return { start: new Date(wallClockToUtc(parts, start)), end: new Date(wallClockToUtc(parts, end)) };
      })
      .filter((window): window is { start: Date; end: Date } => !!window);

    const free = windows.length
      ? freeWindows({
          windows,
          busy,
          now,
          rest_minutes: restMinutes,
          ...(restAfter !== undefined ? { rest_after_minutes: restAfter } : {}),
          protected_windows: protectedWindows,
        })
      : [];

    const disruptions = detectDisruptions({
      now,
      tasks,
      blocks: blocks.map((block) => ({ ...block, attached_task_ids: attached.get(block.id) ?? [] })),
      started_task_ids: started.map((event) => event.task_id),
      capacity: { time_minutes: built.meta.capacity.time_minutes, source: built.meta.capacity.source },
      checkin: built.meta.checkin
        ? { minutes_available: built.meta.checkin.minutes_available, energy: built.meta.checkin.energy }
        : null,
      free_windows: free,
    });

    return {
      disruptions,
      context: {
        now: now.toISOString(),
        timezone: built.timezone,
        local_date: parts.dateKey,
        capacity: built.meta.capacity,
        free_windows: free.map((window) => ({ start: window.start.toISOString(), end: window.end.toISOString() })),
      },
    };
  }

  /**
   * Rebuilds the rest of the day as a change set the user can inspect and
   * approve. Nothing is applied here — the existing approval path (with its
   * autonomy gating and optimistic concurrency) does that.
   */
  async proposeRecovery(userId: string, now: Date = new Date()) {
    const detected = await this.detectDisruptions(userId, now);
    if (!detected.disruptions.length) {
      return { change_set: null, disruptions: [], reason: 'nothing_to_recover', method: null, context: detected.context };
    }
    if (!detected.context.free_windows.length) {
      return { change_set: null, disruptions: detected.disruptions, reason: 'no_free_time', method: null, context: detected.context };
    }

    const ranked = await this.ranking.rank(userId, { now });
    const byId = new Map(ranked.rows.map((row) => [row.id, row]));
    const titles = new Map(ranked.rows.map((row) => [row.id, row.title]));
    // Fit the day using how long this user's work actually takes, not the
    // number they typed when they created the task.
    const { model } = await this.estimates(userId, now);

    // The chosen method is what makes «روش برنامه‌ریزی» more than a stored row.
    const profile = await this.prisma.planning_profiles.findFirst({
      where: { user_id: userId, is_active: true },
      include: { planning_methods: true },
    });
    const method = activeMethod(profile?.planning_methods ?? []);
    const parts = localParts(now, detected.context.timezone);
    // Energy-based needs the hours this user actually finishes work in; without
    // a learned pattern it must fall back to the plain fit, not to a guess.
    let peak: { from: number; to: number } | null = null;
    if (method?.type === 'ENERGY_BASED') {
      const patterns = await this.patterns(userId, now);
      if (patterns.state === 'learned') {
        const busiest = patterns.hourly.reduce((best, bucket) => (bucket.count > best.count ? bucket : best), patterns.hourly[0]);
        if (busiest.count > 0) peak = { from: busiest.from, to: busiest.to };
      }
    }

    const shaped = shapePlan({
      candidates: ranked.ranked.ready.map((item) => {
        const task = byId.get(item.task_id);
        return {
          id: item.task_id,
          title: String(titles.get(item.task_id) ?? ''),
          estimated_duration_minutes: applyEstimate(task?.estimated_duration_minutes ?? null, model),
          score: item.score,
          due_at: task?.due_date ?? null,
          priority: (task?.user_priority as string | null) ?? null,
          importance: (task?.importance as string | null) ?? null,
        };
      }),
      windows: detected.context.free_windows.map((window) => ({ start: window.start, end: window.end })),
      method,
      now,
      peak_hours: peak,
      timezone_offset_ms: parts.offsetMs,
    });
    const proposed = shaped.items;

    if (!proposed.length) {
      return {
        change_set: null,
        disruptions: detected.disruptions,
        reason: 'nothing_fits',
        method: shaped.method,
        skipped: shaped.skipped,
        context: detected.context,
      };
    }

    const items = proposed.map((item) => {
      const task = byId.get(item.task_id)!;
      return {
        change_type: 'RESCHEDULE' as const,
        target_entity_type: 'TASK',
        target_entity_id: item.task_id,
        from_state: { scheduled_slot_id: task.scheduled_slot_id },
        to_state: {
          preferred_time_window_start: item.start_at,
          preferred_time_window_end: item.end_at,
          // Descriptive only: lets the UI show what is being moved without a
          // second query. The apply path ignores it.
          task_title: titles.get(item.task_id) ?? '',
        },
        reason: 'recovery_fit',
        confidence: item.confidence,
        impact_level: 'LOW' as const,
        autonomy: 'USER_APPROVAL' as const,
      };
    });

    const changeSet = await this.prisma.change_sets.create({
      data: {
        user_id: userId,
        trigger_type: 'CAPACITY_CHANGE',
        // A rebuilt day always needs a human decision: the whole point is that
        // the user keeps control of their own schedule.
        status: 'PENDING_USER',
        impact_analysis: {
          disruptions: detected.disruptions,
          free_windows: detected.context.free_windows,
          proposed_count: items.length,
          // Which method shaped this plan, and what it left out — readable
          // later from GET /planning/change-sets/:id without a second query.
          method: shaped.method,
          skipped: shaped.skipped,
        } as unknown as object,
        change_set_items: {
          create: items.map((item) => ({
            change_type: item.change_type,
            target_entity_type: item.target_entity_type,
            target_entity_id: item.target_entity_id,
            from_state: item.from_state,
            to_state: item.to_state,
            reason: item.reason,
            confidence: item.confidence,
            impact_level: item.impact_level,
          })),
        },
      },
      include: { change_set_items: true },
    });

    // Same shape as GET /planning/change-sets/:id — one contract, one parser.
    return {
      change_set: this.serialize(changeSet),
      disruptions: detected.disruptions,
      reason: 'proposed',
      method: shaped.method,
      skipped: shaped.skipped,
      context: detected.context,
    };
  }

  /**
   * C-008 — the same day shaped by several methods, side by side.
   *
   * One snapshot (today's free windows, the ranked ready tasks, the learned
   * estimates) is run through each requested method; nothing is written. The
   * requested methods win, then the profile's enabled ones, then every method —
   * so a fresh account can still see what the choice would do.
   */
  async comparePlans(userId: string, dto: z.infer<typeof ComparePlansSchema>, now: Date = new Date()) {
    const detected = await this.detectDisruptions(userId, now);
    const ranked = await this.ranking.rank(userId, { now });
    const byId = new Map(ranked.rows.map((row) => [row.id, row]));
    const titles = new Map(ranked.rows.map((row) => [row.id, row.title]));
    const { model } = await this.estimates(userId, now);

    const profile = await this.prisma.planning_profiles.findFirst({
      where: { user_id: userId, is_active: true },
      include: { planning_methods: true },
    });
    const enabled: MethodChoice[] = (profile?.planning_methods ?? [])
      .filter((row) => row.is_enabled !== false)
      .map((row) => ({
        type: row.method_type as MethodType,
        configuration: (row.configuration && typeof row.configuration === 'object' ? row.configuration : {}) as Record<string, unknown>,
      }))
      .filter((row) => METHOD_PRECEDENCE.includes(row.type));

    const requested: MethodType[] = dto.methods?.length
      ? dto.methods
      : enabled.length
        ? enabled.map((row) => row.type)
        : METHOD_PRECEDENCE;
    const methods: MethodChoice[] = requested.map(
      (type) => enabled.find((row) => row.type === type) ?? { type, configuration: {} },
    );

    const parts = localParts(now, detected.context.timezone);
    let peak: { from: number; to: number } | null = null;
    if (methods.some((method) => method.type === 'ENERGY_BASED')) {
      const patterns = await this.patterns(userId, now);
      if (patterns.state === 'learned') {
        const busiest = patterns.hourly.reduce((best, bucket) => (bucket.count > best.count ? bucket : best), patterns.hourly[0]);
        if (busiest.count > 0) peak = { from: busiest.from, to: busiest.to };
      }
    }

    const comparisons = comparePlans({
      candidates: ranked.ranked.ready.map((item) => {
        const task = byId.get(item.task_id);
        return {
          id: item.task_id,
          title: String(titles.get(item.task_id) ?? ''),
          estimated_duration_minutes: applyEstimate(task?.estimated_duration_minutes ?? null, model),
          score: item.score,
          due_at: task?.due_date ?? null,
          priority: (task?.user_priority as string | null) ?? null,
          importance: (task?.importance as string | null) ?? null,
        };
      }),
      windows: detected.context.free_windows.map((window) => ({ start: window.start, end: window.end })),
      methods,
      now,
      peak_hours: peak,
      timezone_offset_ms: parts.offsetMs,
    }).map((comparison) => ({
      ...comparison,
      items: comparison.items.map((item) => ({ ...item, title: String(titles.get(item.task_id) ?? '') })),
    }));

    return {
      comparisons,
      context: {
        now: now.toISOString(),
        timezone: detected.context.timezone,
        local_date: detected.context.local_date,
        free_windows: detected.context.free_windows,
        candidate_count: ranked.ranked.ready.length,
      },
    };
  }

  async dailyReview(userId: string, date?: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timeZone = user?.timezone || 'UTC';
    const dateKey = date ?? (await this.todayKey(userId));
    if (!this.isDateKey(dateKey)) throw AppError.validation('date must be a valid YYYY-MM-DD calendar date', { date });

    const { start, end } = this.dayBounds(dateKey, timeZone);
    const nextStart = new Date(end.getTime() + 1);
    const nextEnd = new Date(nextStart.getTime() + 24 * 3600 * 1000 - 1);

    const [completed, open, overdue, tomorrowEntries, suggestions] = await Promise.all([
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null, completed_at: { gte: start, lte: end } },
        orderBy: { completed_at: 'desc' },
      }),
      this.prisma.tasks.findMany({
        where: {
          user_id: userId,
          deleted_at: null,
          status: { in: ['INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'BLOCKED', 'STUCK'] },
          OR: [{ due_date: { gte: start, lte: end } }, { due_date: null }],
        },
        orderBy: [{ system_ranking: 'desc' }, { created_at: 'asc' }],
        take: 50,
      }),
      this.prisma.tasks.findMany({
        where: {
          user_id: userId,
          deleted_at: null,
          due_date: { lt: start },
          status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] },
        },
        orderBy: { due_date: 'asc' },
        take: 50,
      }),
      this.prisma.calendar_entries.findMany({
        where: { calendars: { user_id: userId }, deleted_at: null, start_at: { gte: nextStart, lte: nextEnd } },
        orderBy: { start_at: 'asc' },
      }),
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null, status: { in: ['READY', 'INBOX'] } },
        orderBy: [{ system_ranking: 'desc' }, { due_date: 'asc' }],
        take: 3,
      }),
    ]);

    const brief = (t: tasks) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      due_date: t.due_date,
      estimated_duration_minutes: t.estimated_duration_minutes,
      user_priority: t.user_priority,
      context: t.context,
    });

    return {
      date: dateKey,
      timezone: timeZone,
      stats: { completed: completed.length, open: open.length, overdue: overdue.length },
      completed: completed.map(brief),
      pending: open.map(brief),
      overdue: overdue.map(brief),
      tomorrow_commitments: tomorrowEntries.map((e) => ({
        id: e.id,
        title: e.title,
        entry_type: e.entry_type,
        start_at: e.start_at,
        end_at: e.end_at,
      })),
      suggestions: suggestions.map(brief),
      // Non-punitive framing (F10): the review reports facts and offers choices.
      message:
        completed.length > 0
          ? `امروز ${completed.length} کار انجام شد. فردا ${tomorrowEntries.length} تعهد ثابت داری.`
          : 'امروز چیزی ثبت نشده؛ فردا با یک قدم کوچک شروع کنیم.',
    };
  }

  /**
   * v0.38 (B) — seven-day summary: facts and a non-punitive narrative, no LLM.
   * Window = the 7 local calendar days ending on `end` (default: today).
   */
  async weeklySummary(userId: string, end?: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timeZone = user?.timezone || 'UTC';
    const endKey = end ?? (await this.todayKey(userId));
    if (!this.isDateKey(endKey)) throw AppError.validation('end must be a valid YYYY-MM-DD calendar date', { end });

    const endDate = new Date(`${endKey}T00:00:00Z`);
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) days.push(new Date(endDate.getTime() - i * 86_400_000).toISOString().slice(0, 10));
    const fromKey = days[0];
    const { start } = this.dayBounds(fromKey, timeZone);
    const { end: endBound } = this.dayBounds(endKey, timeZone);

    const localDate = (at: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

    const [completedTasks, created, overdue, checkins, entries] = await Promise.all([
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null, completed_at: { gte: start, lte: endBound } },
        select: { completed_at: true },
      }),
      this.prisma.tasks.count({ where: { user_id: userId, deleted_at: null, created_at: { gte: start, lte: endBound } } }),
      this.prisma.tasks.count({
        where: {
          user_id: userId,
          deleted_at: null,
          due_date: { lte: endBound },
          status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] },
        },
      }),
      this.prisma.daily_checkins.findMany({
        where: {
          user_id: userId,
          local_date: { gte: new Date(`${fromKey}T00:00:00Z`), lte: new Date(`${endKey}T00:00:00Z`) },
        },
        select: { local_date: true, energy: true },
      }),
      this.prisma.calendar_entries.count({
        where: { calendars: { user_id: userId }, deleted_at: null, start_at: { gte: start, lte: endBound } },
      }),
    ]);

    const completedByDay = new Map<string, number>(days.map((day) => [day, 0]));
    for (const task of completedTasks) {
      if (!task.completed_at) continue;
      const key = localDate(task.completed_at);
      if (completedByDay.has(key)) completedByDay.set(key, (completedByDay.get(key) ?? 0) + 1);
    }
    const checkinsByDay = new Map<string, number>(days.map((day) => [day, 0]));
    for (const checkin of checkins) {
      const key = checkin.local_date.toISOString().slice(0, 10);
      if (checkinsByDay.has(key)) checkinsByDay.set(key, (checkinsByDay.get(key) ?? 0) + 1);
    }

    let bestDay: { date: string; completed: number } | null = null;
    for (const day of days) {
      const count = completedByDay.get(day) ?? 0;
      if (count > 0 && (!bestDay || count > bestDay.completed)) bestDay = { date: day, completed: count };
    }

    const stats: WeeklyStats = {
      completed: completedTasks.length,
      created,
      overdue_open: overdue,
      checkins: checkins.length,
      avg_energy: averageEnergy(checkins.map((checkin) => checkin.energy)),
      calendar_entries: entries,
      best_day: bestDay,
    };

    return {
      period: { from: fromKey, to: endKey, timezone: timeZone },
      stats,
      days: days.map((date) => ({ date, completed: completedByDay.get(date) ?? 0, checkins: checkinsByDay.get(date) ?? 0 })),
      narrative: buildWeeklyNarrative(stats),
    };
  }

  async applyDailyReviewDecisions(userId: string, dto: DailyReviewDecisionsDto) {
    const results: Array<{ task_id: string; action: string; status: string; proposals?: unknown }> = [];
    for (const decision of dto.decisions) {
      const task = await this.prisma.tasks.findFirst({ where: { id: decision.task_id, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', decision.task_id);

      if (decision.action === 'postpone') {
        const base = task.due_date ?? new Date();
        await this.prisma.tasks.update({ where: { id: task.id }, data: { due_date: new Date(base.getTime() + 24 * 3600 * 1000) } });
        results.push({ task_id: task.id, action: 'postpone', status: task.status });
      } else if (decision.action === 'drop') {
        // Dropping is a lifecycle transition: CANCELED plus the ABANDONED
        // execution event, in one transaction — the history must see the drop.
        const { transitions } = await this.prisma.$transaction((tx) =>
          transitionLifecycle(tx, userId, [task.id], 'CANCELED'),
        );
        results.push({ task_id: task.id, action: 'drop', status: transitions[0]?.to ?? task.status });
      } else if (decision.action === 'breakdown') {
        const proposal = await this.tasks.breakdown(userId, task.id, { mode: 'ai_suggested' });
        results.push({
          task_id: task.id,
          action: 'breakdown',
          status: task.status,
          proposals: 'proposed_subtasks' in proposal ? proposal.proposed_subtasks : undefined,
        });
      } else {
        results.push({ task_id: task.id, action: 'keep', status: task.status });
      }
    }
    return { applied: results.length, results };
  }

  private isDateKey(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }

  private async todayKey(userId: string): Promise<string> {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timeZone = user?.timezone || 'UTC';
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  /** UTC bounds of a local calendar day in the user's timezone. */
  private dayBounds(dateKey: string, timeZone: string): { start: Date; end: Date } {
    const [year, month, day] = dateKey.split('-').map(Number);
    const guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    const offsetMinutes = this.tzOffsetMinutes(guess, timeZone);
    const start = new Date(guess.getTime() - offsetMinutes * 60_000);
    return { start, end: new Date(start.getTime() + 24 * 3600 * 1000 - 1) };
  }

  private tzOffsetMinutes(at: Date, timeZone: string): number {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return (asUtc - at.getTime()) / 60_000;
  }

  // ---------- Context snapshot (F09/F14) ----------
  /**
   * The day's snapshot.
   *
   * Bounds and capacity come from the user's own timezone and the active
   * working-hours rule, so «زمان آزاد امروز» means what the planner means by it.
   * It used to be a hard-coded 16h minus every entry of the server's day — 16h
   * free on the card next to «۶۰ دقیقه وقت واقعی» on the disruption card below
   * it — and `now.setHours(0, 0, 0, 0)` mutated the `now` that `time_of_day`
   * was read from, so the day part was always «morning».
   */
  async context(userId: string, q: Record<string, string | undefined>) {
    const now = new Date();
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    const timezone = user?.timezone ?? 'Asia/Tehran';
    const parts = localParts(now, timezone);
    const dayStart = new Date(wallClockToUtc(parts, 0));
    const dayEnd = new Date(wallClockToUtc(parts, 24 * 60));
    const localHour = Math.floor(parts.minutesOfDay / 60);

    const [urgent, upcoming, todayEntries, energyCounts, workingHours] = await Promise.all([
      this.prisma.tasks.count({
        where: { user_id: userId, deleted_at: null, status: { in: ['READY', 'INBOX', 'SCHEDULED', 'IN_PROGRESS'] }, due_date: { lte: dayEnd } },
      }),
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null, due_date: { not: null, gte: now }, status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] } },
        orderBy: { due_date: 'asc' },
        take: 5,
      }),
      this.prisma.calendar_entries.findMany({
        where: { calendars: { user_id: userId }, deleted_at: null, start_at: { lt: dayEnd }, end_at: { gt: dayStart } },
        orderBy: { start_at: 'asc' },
      }),
      this.prisma.tasks.groupBy({
        by: ['energy_level'],
        where: { user_id: userId, deleted_at: null, status: { in: ['INBOX', 'READY'] } },
        _count: { _all: true },
      }),
      this.prisma.planning_rules.findFirst({
        where: { rule_type: 'WORKING_HOURS', planning_profiles: { user_id: userId, is_active: true } },
        select: { rule_value: true },
      }),
    ]);

    // Same calculation the planner runs (ranking.buildContext → timeCapacity):
    // remaining working hours, minus elapsed time, fixed commitments inside those
    // hours and breaks. No rule → the labelled 8h assumption, never «16h».
    const capacity = timeCapacity({
      rule: parseWorkingHours(workingHours?.rule_value),
      now,
      timezone,
      busy: todayEntries
        .filter((entry) => entry.entry_type === 'FIXED_COMMITMENT' || entry.entry_type === 'SHARED_COMMITMENT')
        .map((entry) => ({ start: entry.start_at, end: entry.end_at })),
    });

    const busyMinutes = todayEntries.reduce(
      (sum, entry) =>
        sum +
        Math.max(
          0,
          Math.min(entry.end_at.getTime(), dayEnd.getTime()) - Math.max(entry.start_at.getTime(), dayStart.getTime()),
        ) /
          60000,
      0,
    );

    return {
      time_context: {
        current_time: now.toISOString(),
        time_of_day: localHour < 12 ? 'morning' : localHour < 17 ? 'afternoon' : 'evening',
        day_of_week: now.getDay(),
        timezone,
      },
      energy_context: { current_energy_level: q.energy_level?.toUpperCase() ?? null },
      priority_context: {
        urgent_tasks_count: urgent,
        upcoming_deadlines: upcoming.map((t) => ({ id: t.id, title: t.title, due_date: t.due_date })),
      },
      environment_context: { location: q.location ?? null },
      capacity_context: {
        free_minutes_today: capacity.time_minutes,
        busy_minutes_today: Math.round(busyMinutes),
        today_entries: todayEntries.length,
        capacity_source: capacity.source,
      },
      energy_distribution: energyCounts.map((e) => ({ energy_level: e.energy_level, count: e._count._all })),
    };
  }

  async suggestStyle(userId: string) {
    const [total, quickWins, overdue, withEstimate] = await Promise.all([
      this.prisma.tasks.count({ where: { user_id: userId, deleted_at: null, status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] } } }),
      this.prisma.tasks.count({ where: { user_id: userId, deleted_at: null, status: { in: ['INBOX', 'READY'] }, estimated_duration_minutes: { lte: 2 } } }),
      this.prisma.tasks.count({ where: { user_id: userId, deleted_at: null, due_date: { lt: new Date() }, status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] } } }),
      this.prisma.tasks.count({ where: { user_id: userId, deleted_at: null, estimated_duration_minutes: { not: null } } }),
    ]);
    const reasons: string[] = [];
    let method = 'FLEXIBLE';
    if (overdue > 3) {
      method = 'MIT';
      reasons.push(`${overdue} تسک از موعد گذشته — شروع با مهم‌ترین کار (MIT) بار ذهنی را کم می‌کند`);
    } else if (quickWins >= 3) {
      method = 'TIME_BLOCKING';
      reasons.push(`${quickWins} کار زیر ۲ دقیقه — بلوک‌بندی زمانی کوتاه برای تخلیه سریع مناسب است`);
    } else if (total > 10 && withEstimate < total / 2) {
      method = 'POMODORO';
      reasons.push('بیشتر تسک‌ها تخمین مدت ندارند — جلسات پومودورو کوتاه شروع را آسان‌تر می‌کند');
    } else {
      reasons.push('حجم کار متعادل است — برنامه‌ریزی انعطاف‌پذیر با فضای باز توصیه می‌شود');
    }
    return { suggested_method: method, confidence: 0.6, reasons, stats: { total, quickWins, overdue, withEstimate } };
  }

  private serialize(cs: Prisma.change_setsGetPayload<{ include: { change_set_items: true } }>) {
    return {
      change_set_id: cs.id,
      status: cs.status,
      trigger_type: cs.trigger_type,
      impact_analysis: cs.impact_analysis,
      created_at: cs.created_at,
      decided_at: cs.decided_at,
      applied_at: cs.applied_at,
      changes: (cs.change_set_items ?? []).map((i) => ({
        id: i.id,
        change_type: i.change_type,
        target_entity_type: i.target_entity_type,
        target_entity_id: i.target_entity_id,
        from_state: i.from_state,
        to_state: i.to_state,
        reason: i.reason,
        confidence: Number(i.confidence),
        impact_level: i.impact_level,
      })),
    };
  }
}
