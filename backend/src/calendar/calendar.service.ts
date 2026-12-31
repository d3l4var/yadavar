import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type calendar_entries } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { transitionLifecycle } from '../tasks/task-lifecycle';
import { LabelsService } from '../labels/labels.service';
import { resolveLimit } from '../common/pagination';
import { resolveAggregatePeriod, isValidTimeZone, dateKeyAt, addDateDays, zonedStartOfDay } from './calendar-timezone';


/** Meteorological season for a date; flipped for the southern hemisphere. */
export function seasonFor(date: Date, hemisphere: 'north' | 'south' = 'north'): 'spring' | 'summer' | 'autumn' | 'winter' {
  const month = date.getUTCMonth(); // 0-11
  const north: Array<'spring' | 'summer' | 'autumn' | 'winter'> = [
    'winter', 'winter', 'spring', 'spring', 'spring', 'summer',
    'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter',
  ];
  const season = north[month];
  if (hemisphere === 'north') return season;
  const flip = { spring: 'autumn', autumn: 'spring', summer: 'winter', winter: 'summer' } as const;
  return flip[season];
}

/** Inclusive date range for a calendar view, anchored on `anchor`. */
export function rangeForView(view: 'month' | 'season' | 'year', anchor: Date, hemisphere: 'north' | 'south' = 'north') {
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth();
  const start = new Date(Date.UTC(y, 0, 1));
  const end = new Date(Date.UTC(y, 11, 31, 23, 59, 59, 999));

  if (view === 'year') return { start, end, label: String(y) };

  if (view === 'month') {
    const s = new Date(Date.UTC(y, m, 1));
    const e = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
    return { start: s, end: e, label: `${y}-${String(m + 1).padStart(2, '0')}` };
  }

  // season: meteorological seasons, flipped for the southern hemisphere
  const season = seasonFor(anchor, hemisphere);
  const northStartMonth: Record<string, number> = { spring: 2, summer: 5, autumn: 8, winter: 11 };
  const southStartMonth: Record<string, number> = { spring: 8, summer: 11, autumn: 2, winter: 5 };
  const startMonth = (hemisphere === 'north' ? northStartMonth : southStartMonth)[season];
  const s = new Date(Date.UTC(y, startMonth, 1));
  const e = new Date(Date.UTC(y, startMonth + 3, 0, 23, 59, 59, 999));
  return { start: s, end: e, label: `${season}-${y}` };
}

export const CalendarEntryCreateSchema = z.object({
  calendar_id: z.string().uuid(),
  entry_type: z.enum(['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT']),
  title: z.string().trim().min(1).max(200),
  description: z.string().optional(),
  start_at: z.coerce.date(),
  end_at: z.coerce.date(),
  all_day: z.boolean().optional(),
  location: z.string().max(200).optional(),
  label_ids: z.array(z.string().uuid()).optional(),
});

export const CalendarEntryUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().nullable().optional(),
  start_at: z.coerce.date().optional(),
  end_at: z.coerce.date().optional(),
  all_day: z.boolean().optional(),
  location: z.string().max(200).nullable().optional(),
  entry_type: z.enum(['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT']).optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  requires_confirmation: z.boolean().optional(),
});

export const MethodTypeEnum = z.enum(['TIME_BLOCKING', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED', 'FLEXIBLE']);

/**
 * `type` is what create accepts and `method_type` is what the API returns, so a
 * client that round-trips a profile used to get a 400. Both names are accepted;
 * exactly one must be present.
 */
const MethodInput = z
  .object({
    type: MethodTypeEnum.optional(),
    method_type: MethodTypeEnum.optional(),
    is_enabled: z.boolean().optional(),
    configuration: z.record(z.string(), z.any()).optional(),
  })
  .refine((value) => !!(value.type ?? value.method_type), { message: 'type (or method_type) is required' });

const RuleInput = z.object({
  rule_type: z.enum(['WORKING_HOURS', 'FIXED_NON_MOVABLE', 'DAILY_FLOATING', 'FREE_TIME_PROTECTED', 'REST_INCLUDED', 'DAILY_REVIEW']),
  rule_value: z.record(z.string(), z.any()),
});

export const PlanningProfileCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  // Creating the rule and activating it is one intent, not two. Without this
  // field zod strips it, the service never sees it, and the caller has to PATCH
  // afterwards — which no create-only UI does.
  is_active: z.boolean().optional(),
  methods: z.array(MethodInput).optional(),
  rules: z.array(RuleInput).optional(),
  autonomy_policies: z
    .array(
      z.object({
        change_type: z.enum(['FLOATING_MOVE', 'TIME_ADJUST', 'TASK_SPLIT', 'FIXED_CHANGE', 'PRIORITY_CHANGE', 'FIXED_RESCHEDULE', 'DELETE', 'STYLE_CHANGE', 'MULTI_DAY_REPLAN', 'PROTECTED_CHANGE']),
        autonomy_level: z.enum(['AUTO', 'SUGGEST', 'USER_APPROVAL', 'FORBIDDEN']),
      }),
    )
    .optional(),
});

export const PlanningProfileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
  // Without these two, a method could only ever be chosen at creation time: the
  // whole «روش برنامه‌ریزی» setting had no way to reach the database. Both lists
  // replace what is stored — a list of methods means "these are my methods".
  methods: z.array(MethodInput).optional(),
  rules: z.array(RuleInput).optional(),
  // Autonomy is a per-profile list like methods: what the engine may do on its
  // own is editable after creation, and the list replaces what is stored.
  autonomy_policies: z
    .array(
      z.object({
        change_type: z.enum(['FLOATING_MOVE', 'TIME_ADJUST', 'TASK_SPLIT', 'FIXED_CHANGE', 'PRIORITY_CHANGE', 'FIXED_RESCHEDULE', 'DELETE', 'STYLE_CHANGE', 'MULTI_DAY_REPLAN', 'PROTECTED_CHANGE']),
        autonomy_level: z.enum(['AUTO', 'SUGGEST', 'USER_APPROVAL', 'FORBIDDEN']),
      }),
    )
    .optional(),
});

export const BlockAttachSchema = z.object({
  entity_type: z.enum(['TASK', 'NOTE']),
  entity_id: z.string().uuid(),
});

export const RecurrencePatternCreateSchema = z.object({
  pattern_type: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM']),
  rule: z.record(z.string(), z.any()),
  start_date: z.coerce.date(),
  end_date: z.coerce.date().optional(),
});

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelsService,
  ) {}

  // ---------- Calendars ----------
  async listCalendars(userId: string) {
    const [calendars, user] = await Promise.all([
      this.prisma.calendars.findMany({ where: { user_id: userId }, orderBy: { created_at: 'asc' } }),
      this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } }),
    ]);
    const fallbackTimezone = isValidTimeZone(user?.timezone) ? user.timezone : 'Asia/Tehran';
    // The client must use the same effective zone that aggregate endpoints use,
    // even if an old/imported calendar contains an invalid timezone identifier.
    return calendars.map((calendar) => ({
      ...calendar,
      timezone: isValidTimeZone(calendar.timezone) ? calendar.timezone : fallbackTimezone,
    }));
  }

  async createCalendar(userId: string, dto: { name: string; timezone?: string; default_view?: string }) {
    if (dto.timezone !== undefined && !isValidTimeZone(dto.timezone)) {
      throw AppError.validation('timezone must be a valid IANA timezone identifier');
    }
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    const timezone = dto.timezone ?? (isValidTimeZone(user?.timezone) ? user.timezone : 'Asia/Tehran');
    return this.prisma.calendars.create({
      data: { user_id: userId, name: dto.name, timezone, default_view: dto.default_view ?? 'week' },
    });
  }

  async assertCalendar(userId: string, calendarId: string, client: Prisma.TransactionClient = this.prisma) {
    const cal = await client.calendars.findFirst({ where: { id: calendarId, user_id: userId } });
    if (!cal) throw AppError.notFound('Calendar', calendarId);
    return cal;
  }

  // ---------- Entries ----------
  async listEntries(userId: string, q: Record<string, string | undefined>) {
    const rows = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        ...(q.calendar_id ? { calendar_id: q.calendar_id } : {}),
        ...(q.entry_type ? { entry_type: q.entry_type as Prisma.calendar_entriesWhereInput['entry_type'] } : {}),
        // Overlap, not containment: a block that starts before the window or
        // ends after it still occupies days inside the window.
        ...(q.start_date || q.end_date
          ? {
              ...(q.end_date ? { start_at: { lt: new Date(q.end_date) } } : {}),
              ...(q.start_date ? { end_at: { gt: new Date(q.start_date) } } : {}),
            }
          : {}),
        ...(q.label_id
          ? { label_relations: { some: { label_id: q.label_id, entity_type: 'CALENDAR_ENTRY' } } }
          : {}),
      },
      orderBy: { start_at: 'asc' },
      take: resolveLimit(q, 100),
    });
    const labelMap = await this.labels.labelsFor('CALENDAR_ENTRY', rows.map((r) => r.id));
    const counts = await this.attachedCounts(userId, rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, labels: labelMap.get(r.id) ?? [], attached: counts.get(r.id) ?? { tasks: 0, notes: 0 } }));
  }




  /** How many tasks and notes sit inside each block (single query per type). */
  private async attachedCounts(userId: string, entryIds: string[]) {
    const map = new Map<string, { tasks: number; notes: number }>();
    if (!entryIds.length) return map;
    for (const id of entryIds) map.set(id, { tasks: 0, notes: 0 });

    const [taskRows, noteRels] = await Promise.all([
      this.prisma.tasks.findMany({
        where: { user_id: userId, scheduled_slot_id: { in: entryIds }, deleted_at: null },
        select: { scheduled_slot_id: true },
      }),
      this.prisma.entity_relations.findMany({
        where: { relation_type: 'CALENDAR_TO_NOTE', source_entity_type: 'CALENDAR_ENTRY', source_entity_id: { in: entryIds } },
        select: { source_entity_id: true },
      }),
    ]);
    for (const row of taskRows) {
      const bucket = map.get(row.scheduled_slot_id!);
      if (bucket) bucket.tasks += 1;
    }
    for (const rel of noteRels) {
      const bucket = map.get(rel.source_entity_id);
      if (bucket) bucket.notes += 1;
    }
    return map;
  }

  // ---------- Block membership (tasks & notes inside a calendar block) ----------
  /** The caller's calendar entry that covers `at`, if any. */
  async resolveBlockFor(userId: string, at: Date | null | undefined) {
    if (!at || Number.isNaN(at.getTime())) return null;
    return this.prisma.calendar_entries.findFirst({
      where: { calendars: { user_id: userId }, deleted_at: null, start_at: { lte: at }, end_at: { gte: at } },
      orderBy: { start_at: 'asc' },
      select: { id: true },
    });
  }

  /** Tasks and notes currently attached to a block. */
  async itemsForEntry(userId: string, entryId: string) {
    await this.getEntry(userId, entryId);
    const [tasks, noteRels] = await Promise.all([
      this.prisma.tasks.findMany({
        where: { user_id: userId, scheduled_slot_id: entryId, deleted_at: null },
        orderBy: { created_at: 'asc' },
        select: { id: true, title: true, status: true, estimated_duration_minutes: true, due_date: true },
      }),
      this.prisma.entity_relations.findMany({
        where: { relation_type: 'CALENDAR_TO_NOTE', source_entity_type: 'CALENDAR_ENTRY', source_entity_id: entryId },
        select: { target_entity_id: true },
      }),
    ]);
    const noteIds = noteRels.map((r) => r.target_entity_id);
    const notes = noteIds.length
      ? await this.prisma.notes.findMany({
          where: { id: { in: noteIds }, user_id: userId, archived_at: null },
          select: { id: true, title: true, template_type: true, updated_at: true },
        })
      : [];
    return { entry_id: entryId, tasks, notes };
  }

  /** Attach a task or note to a block; idempotent. */
  async attachItem(userId: string, entryId: string, entityType: 'TASK' | 'NOTE', entityId: string) {
    if (entityType === 'TASK') {
      await this.prisma.$transaction(async (tx) => {
        // All task/calendar membership writers lock the task first, then calendar
        // entries in id order. This serializes attach against task deletion.
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${entityId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        const task = await tx.tasks.findFirst({ where: { id: entityId, user_id: userId, deleted_at: null } });
        if (!task) throw AppError.notFound('Task', entityId);

        const lockIds = [...new Set([entryId, ...(task.scheduled_slot_id ? [task.scheduled_slot_id] : [])])].sort();
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM calendar_entries WHERE id IN (${Prisma.join(lockIds)}) ORDER BY id FOR UPDATE
        `;
        const target = await tx.calendar_entries.findFirst({
          where: { id: entryId, calendars: { user_id: userId }, deleted_at: null },
        });
        if (!target) throw AppError.notFound('CalendarEntry', entryId);
        if (task.scheduled_slot_id === entryId) return;

        if (task.scheduled_slot_id) {
          const previous = await tx.calendar_entries.findFirst({
            where: { id: task.scheduled_slot_id, calendars: { user_id: userId }, deleted_at: null },
          });
          if (previous?.source_entity_type === 'TASK' && previous.source_entity_id === task.id) {
            // Moving the task does not delete its former time block; it becomes
            // a normal calendar block, which may still carry user intent.
            await tx.calendar_entries.update({
              where: { id: previous.id },
              data: { source_entity_type: null, source_entity_id: null },
            });
          }
        }
        await tx.tasks.update({ where: { id: entityId }, data: { scheduled_slot_id: entryId } });
      });
    } else {
      await this.getEntry(userId, entryId);
      const note = await this.prisma.notes.findFirst({ where: { id: entityId, user_id: userId } });
      if (!note) throw AppError.notFound('Note', entityId);
      const existing = await this.prisma.entity_relations.findFirst({
        where: { relation_type: 'CALENDAR_TO_NOTE', source_entity_type: 'CALENDAR_ENTRY', source_entity_id: entryId, target_entity_id: entityId },
      });
      if (!existing) {
        await this.prisma.entity_relations.create({
          data: {
            relation_type: 'CALENDAR_TO_NOTE',
            source_entity_type: 'CALENDAR_ENTRY',
            source_entity_id: entryId,
            target_entity_type: 'NOTE',
            target_entity_id: entityId,
          },
        });
      }
    }
    return this.itemsForEntry(userId, entryId);
  }

  /** Detach an item without deleting the calendar block. */
  async detachItem(userId: string, entryId: string, entityType: 'TASK' | 'NOTE', entityId: string) {
    if (entityType === 'TASK') {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${entityId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
        const task = await tx.tasks.findFirst({ where: { id: entityId, user_id: userId, deleted_at: null } });
        if (!task) throw AppError.notFound('Task', entityId);
        await tx.$queryRaw`SELECT id FROM calendar_entries WHERE id = ${entryId}::uuid FOR UPDATE`;
        const entry = await tx.calendar_entries.findFirst({
          where: { id: entryId, calendars: { user_id: userId }, deleted_at: null },
        });
        if (!entry) throw AppError.notFound('CalendarEntry', entryId);

        if (task.scheduled_slot_id !== entryId) return;
        if (entry.source_entity_type === 'TASK' && entry.source_entity_id === task.id) {
          // Keep the block itself; after detaching it is no longer task-owned.
          await tx.calendar_entries.update({
            where: { id: entryId },
            data: { source_entity_type: null, source_entity_id: null },
          });
        }
        await tx.tasks.update({ where: { id: entityId }, data: { scheduled_slot_id: null } });
        if (task.status === 'SCHEDULED') {
          await transitionLifecycle(tx, userId, [entityId], 'READY');
        }
      });
    } else {
      await this.getEntry(userId, entryId);
      await this.prisma.entity_relations.deleteMany({
        where: { relation_type: 'CALENDAR_TO_NOTE', source_entity_type: 'CALENDAR_ENTRY', source_entity_id: entryId, target_entity_id: entityId },
      });
    }
    return this.itemsForEntry(userId, entryId);
  }

  /** Attach a note to whichever block covers `at` (F16 / block membership). */
  async attachNoteByTime(userId: string, noteId: string, at: Date | null | undefined) {
    const block = await this.resolveBlockFor(userId, at);
    if (!block) return null;
    await this.attachItem(userId, block.id, 'NOTE', noteId);
    return block.id;
  }

  // ---------- Aggregated views (month / season / year) ----------
  private async aggregateContext(userId: string, q: Record<string, string | undefined>) {
    const calendar = q.calendar_id
      ? await this.prisma.calendars.findFirst({ where: { id: q.calendar_id, user_id: userId } })
      : await this.prisma.calendars.findFirst({ where: { user_id: userId }, orderBy: { created_at: 'asc' } });
    if (q.calendar_id && !calendar) throw AppError.notFound('Calendar', q.calendar_id);

    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const calendarZone = calendar?.timezone;
    const userZone = user?.timezone;
    const timezone = isValidTimeZone(calendarZone)
      ? calendarZone
      : isValidTimeZone(userZone)
        ? userZone
        : 'Asia/Tehran';
    const timezone_source = isValidTimeZone(calendarZone) ? 'calendar' : isValidTimeZone(userZone) ? 'user' : 'default';
    return { calendarId: calendar?.id ?? null, timezone, timezone_source };
  }

  async summary(userId: string, q: Record<string, string | undefined>) {
    const view = (q.view ?? 'month') as 'month' | 'season' | 'year';
    if (!['month', 'season', 'year'].includes(view)) throw AppError.validation('view must be month, season or year');
    const { calendarId, timezone, timezone_source } = await this.aggregateContext(userId, q);
    let period;
    try {
      period = resolveAggregatePeriod(view, q.anchor, timezone, q.hemisphere === 'south' ? 'south' : 'north', q.calendar === 'persian');
    } catch {
      throw AppError.validation('anchor must be a valid ISO date in the calendar timezone');
    }

    const calendarScope = calendarId ? { id: calendarId } : {};
    const rows = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId, ...calendarScope },
        deleted_at: null,
        start_at: { lt: period.end },
        end_at: { gt: period.start },
      },
      select: { id: true, entry_type: true, title: true, start_at: true, end_at: true, all_day: true },
      orderBy: { start_at: 'asc' },
    });

    const buckets = new Map<string, {
      key: string;
      starts_at?: string;
      entry_count: number;
      busy_minutes: number;
      by_type: Record<string, number>;
      ranges: Array<{ start: string; end: string; title: string; all_day: boolean }>;
    }>();
    const ensure = (key: string, startsAt?: string) => {
      if (!buckets.has(key)) buckets.set(key, {
        key, ...(startsAt ? { starts_at: startsAt } : {}),
        entry_count: 0, busy_minutes: 0, by_type: {}, ranges: [],
      });
      return buckets.get(key)!;
    };

    // Empty cells are part of the API contract: the client can render a complete
    // month/year without guessing dates or parsing timestamps in its own zone.
    if (view === 'month') {
      for (let day = period.startDate; day < period.endDateExclusive; day = addDateDays(day, 1)) ensure(day);
    } else {
      for (const bucket of period.buckets) ensure(bucket.key, bucket.starts_at);
    }

    let totalBusyMs = 0;
    const byType: Record<string, number> = {};
    const daysWithEntries = new Set<string>();

    for (const row of rows) {
      const from = Math.max(row.start_at.getTime(), period.start.getTime());
      const to = Math.min(row.end_at.getTime(), period.end.getTime());
      if (to <= from) continue;
      byType[row.entry_type] = (byType[row.entry_type] ?? 0) + 1;
      if (!row.all_day) totalBusyMs += to - from;

      // Split by calendar-local days. The next boundary is resolved independently,
      // so 23h and 25h DST days neither lose nor double-count elapsed minutes.
      const lastCoveredDay = dateKeyAt(new Date(to - 1), timezone);
      let day = dateKeyAt(new Date(from), timezone);
      const perBucket = new Map<string, { durationMs: number; start: number; end: number }>();
      while (day <= lastCoveredDay) {
        const dayStart = zonedStartOfDay(day, timezone).getTime();
        const nextDayStart = zonedStartOfDay(addDateDays(day, 1), timezone).getTime();
        const sliceStart = Math.max(from, dayStart);
        const sliceEnd = Math.min(to, nextDayStart);
        if (sliceEnd > sliceStart) {
          const key = period.bucketKeyForDate(day);
          const acc = perBucket.get(key) ?? { durationMs: 0, start: sliceStart, end: sliceEnd };
          if (!row.all_day) acc.durationMs += sliceEnd - sliceStart;
          acc.start = Math.min(acc.start, sliceStart);
          acc.end = Math.max(acc.end, sliceEnd);
          perBucket.set(key, acc);
          daysWithEntries.add(day);
        }
        day = addDateDays(day, 1);
      }

      for (const [key, acc] of perBucket) {
        const bucket = ensure(key);
        bucket.entry_count += 1;
        bucket.by_type[row.entry_type] = (bucket.by_type[row.entry_type] ?? 0) + 1;
        bucket.busy_minutes += Math.round(acc.durationMs / 60_000);
        if (bucket.ranges.length < 4) {
          bucket.ranges.push({
            start: new Date(acc.start).toISOString(),
            end: new Date(acc.end).toISOString(),
            title: row.title,
            all_day: row.all_day,
          });
        }
      }
    }

    return {
      view,
      label: period.label,
      season: period.season,
      hemisphere: period.hemisphere,
      calendar_id: calendarId,
      timezone,
      timezone_source,
      range: { start: period.start.toISOString(), end: period.end.toISOString() },
      buckets: [...buckets.values()],
      totals: {
        entry_count: rows.length,
        busy_minutes: Math.round(totalBusyMs / 60_000),
        days_with_entries: daysWithEntries.size,
        by_type: byType,
      },
    };
  }
  /**
   * Goals (هدف) for the aggregate views.
   *
   * A goal in this product is a commitment that occupies whole days — the all-day
   * entries the user lays across the calendar («exam week», «trip», «launch»).
   * They are the records the week grid already rings in the plan's own colour;
   * the month/season/year views surface them as a section so a longer horizon
   * still shows what the period is *for*, not only how busy it is.
   *
   * Read-only over existing rows: no new table, no new write path. Progress
   * comes from the tasks scheduled into the goal's block (scheduled_slot_id),
   * so a goal with no attached tasks reports an honest `null` instead of a fake 0%.
   */
  async goals(userId: string, q: Record<string, string | undefined>) {
    const view = (q.view ?? 'month') as 'month' | 'season' | 'year';
    if (!['month', 'season', 'year'].includes(view)) throw AppError.validation('view must be month, season or year');
    const { calendarId, timezone, timezone_source } = await this.aggregateContext(userId, q);
    let period;
    try {
      period = resolveAggregatePeriod(view, q.anchor, timezone, q.hemisphere === 'south' ? 'south' : 'north', q.calendar === 'persian');
    } catch {
      throw AppError.validation('anchor must be a valid ISO date in the calendar timezone');
    }

    // The exact same half-open timezone-aware period and calendar scope as summary().
    const calendarScope = calendarId ? { id: calendarId } : {};
    const rows = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId, ...calendarScope },
        deleted_at: null,
        all_day: true,
        start_at: { lt: period.end },
        end_at: { gt: period.start },
      },
      select: { id: true, title: true, description: true, entry_type: true, start_at: true, end_at: true },
      orderBy: { start_at: 'asc' },
      take: 50,
    });

    const goalIds = rows.map((r) => r.id);
    const [taskRows, labelMap] = await Promise.all([
      goalIds.length
        ? this.prisma.tasks.findMany({
            where: { user_id: userId, scheduled_slot_id: { in: goalIds }, deleted_at: null },
            select: { scheduled_slot_id: true, status: true },
          })
        : Promise.resolve([] as Array<{ scheduled_slot_id: string | null; status: string }>),
      goalIds.length ? this.labels.labelsFor('CALENDAR_ENTRY', goalIds) : Promise.resolve(new Map()),
    ]);

    const progress = new Map<string, { total: number; completed: number }>();
    for (const task of taskRows) {
      const id = task.scheduled_slot_id;
      if (!id) continue;
      const bucket = progress.get(id) ?? { total: 0, completed: 0 };
      bucket.total += 1;
      if (task.status === 'COMPLETED') bucket.completed += 1;
      progress.set(id, bucket);
    }

    return {
      view,
      label: period.label,
      calendar_id: calendarId,
      timezone,
      timezone_source,
      range: { start: period.start.toISOString(), end: period.end.toISOString() },
      goals: rows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        entry_type: row.entry_type,
        start_at: row.start_at.toISOString(),
        end_at: row.end_at.toISOString(),
        labels: labelMap.get(row.id) ?? [],
        tasks: progress.get(row.id) ?? null,
      })),
    };
  }
  async getEntry(userId: string, id: string) {
    const row = await this.prisma.calendar_entries.findFirst({
      where: { id, calendars: { user_id: userId }, deleted_at: null },
    });
    if (!row) throw AppError.notFound('CalendarEntry', id);
    const labelMap = await this.labels.labelsFor('CALENDAR_ENTRY', [id]);
    const counts = await this.attachedCounts(userId, [id]);
    return { ...row, labels: labelMap.get(id) ?? [], attached: counts.get(id) ?? { tasks: 0, notes: 0 } };
  }

  /**
   * The transactional core of an entry create: validation, the row, its labels
   * and the history record all run on `client`, so a caller can wrap the entry
   * and its back-pointer (task ↔ block) in one transaction. Returns the raw row;
   * the public `createEntry` hydrates it.
   */
  async createEntryWithClient(client: Prisma.TransactionClient, userId: string, dto: z.infer<typeof CalendarEntryCreateSchema>) {
    await this.assertCalendar(userId, dto.calendar_id, client);
    if (dto.end_at < dto.start_at) throw AppError.validation('end_at must be >= start_at');
    const row = await client.calendar_entries.create({
      data: {
        calendar_id: dto.calendar_id,
        entry_type: dto.entry_type,
        title: dto.title,
        description: dto.description ?? null,
        start_at: dto.start_at,
        end_at: dto.end_at,
        all_day: dto.all_day ?? false,
        location: dto.location ?? null,
        origin: 'user',
      },
    });
    await this.labels.assignMany(userId, dto.label_ids, 'CALENDAR_ENTRY', row.id, client);
    await client.schedule_history.create({
      data: { calendar_entry_id: row.id, action: 'CREATE', new_state: this.snapshot(row), origin: 'user' },
    });
    return row;
  }

  async createEntry(userId: string, dto: z.infer<typeof CalendarEntryCreateSchema>) {
    const row = await this.createEntryWithClient(this.prisma, userId, dto);
    return this.getEntry(userId, row.id);
  }

  async updateEntryWithClient(
    client: Prisma.TransactionClient,
    userId: string,
    id: string,
    dto: z.infer<typeof CalendarEntryUpdateSchema>,
    origin: 'user' | 'planning_engine' | 'automation' = 'user',
  ) {
    const current = await client.calendar_entries.findFirst({
      where: { id, calendars: { user_id: userId }, deleted_at: null },
    });
    if (!current) throw AppError.notFound('CalendarEntry', id);
    const timeChanged =
      (dto.start_at && +dto.start_at !== +current.start_at) || (dto.end_at && +dto.end_at !== +current.end_at);
    // Fixed commitments are protected: time changes need explicit user confirmation.
    if (current.entry_type === 'FIXED_COMMITMENT' && timeChanged && !dto.requires_confirmation && origin === 'user') {
      throw AppError.autonomy('Changing a fixed commitment requires explicit confirmation', {
        entry_id: id,
        entry_type: current.entry_type,
        required_action: 'user_approval',
      });
    }
    if (dto.entry_type === 'FIXED_COMMITMENT' && current.entry_type !== 'FIXED_COMMITMENT' && !dto.requires_confirmation) {
      throw AppError.autonomy('Promoting an entry to a fixed commitment requires explicit confirmation', {
        entry_id: id,
        required_action: 'user_approval',
      });
    }
    const nextStart = dto.start_at ?? current.start_at;
    const nextEnd = dto.end_at ?? current.end_at;
    if (nextEnd < nextStart) throw AppError.validation('end_at must be >= start_at');

    const updated = await client.calendar_entries.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.start_at !== undefined ? { start_at: dto.start_at } : {}),
        ...(dto.end_at !== undefined ? { end_at: dto.end_at } : {}),
        ...(dto.all_day !== undefined ? { all_day: dto.all_day } : {}),
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.entry_type !== undefined ? { entry_type: dto.entry_type } : {}),
      },
    });
    await this.labels.replaceMany(userId, dto.label_ids, 'CALENDAR_ENTRY', id, client);
    // The event mirrors its block one way (event -> block), but editing the block
    // from the calendar must not leave the event showing the old title/time:
    // push the shared fields back onto any event that points at this block.
    await client.events.updateMany({
      where: { calendar_entry_id: id },
      data: {
        title: updated.title,
        description: updated.description,
        location: updated.location,
        start_at: updated.start_at,
        end_at: updated.end_at,
        all_day: updated.all_day,
      },
    });
    await client.schedule_history.create({
      data: {
        calendar_entry_id: id,
        action: timeChanged ? 'MOVE' : 'UPDATE',
        previous_state: this.snapshot(current),
        new_state: this.snapshot(updated),
        origin,
      },
    });
    return updated;
  }

  async updateEntry(
    userId: string,
    id: string,
    dto: z.infer<typeof CalendarEntryUpdateSchema>,
    origin: 'user' | 'planning_engine' | 'automation' = 'user',
  ) {
    await this.updateEntryWithClient(this.prisma, userId, id, dto, origin);
    return this.getEntry(userId, id);
  }

  /**
   * The transactional core of a delete: the soft delete, the event links, the
   * tasks that pointed at this block (slot cleared, SCHEDULED → READY through the
   * lifecycle) and the history record all run on `client`. Nothing here can be
   * left half-done when a caller wraps it in a transaction.
   */
  async deleteEntryWithClient(client: Prisma.TransactionClient, userId: string, id: string) {
    const current = await client.calendar_entries.findFirst({
      where: { id, calendars: { user_id: userId }, deleted_at: null },
    });
    if (!current) throw AppError.notFound('CalendarEntry', id);
    await client.calendar_entries.update({ where: { id }, data: { deleted_at: new Date() } });
    // Links pointing at the removed block are dead now: an event would hide its
    // add-to-calendar action until an edit cleared the id, and a task stayed
    // SCHEDULED with a slot that no longer exists.
    await client.events.updateMany({ where: { calendar_entry_id: id }, data: { calendar_entry_id: null } });
    const scheduled = await client.tasks.findMany({
      where: { scheduled_slot_id: id },
      select: { id: true, status: true },
    });
    if (scheduled.length) {
      await client.tasks.updateMany({ where: { scheduled_slot_id: id }, data: { scheduled_slot_id: null } });
      const backToReady = scheduled.filter((task) => task.status === 'SCHEDULED').map((task) => task.id);
      if (backToReady.length) {
        // READY through the lifecycle: one place decides what a status change
        // means (SCHEDULED -> READY records no execution event, but the guarded
        // write stays the same one every other writer uses).
        await transitionLifecycle(client, userId, backToReady, 'READY');
      }
    }
    await client.schedule_history.create({
      data: { calendar_entry_id: id, action: 'DELETE', previous_state: this.snapshot(current), origin: 'user' },
    });
    return { deleted: true };
  }

  async deleteEntry(userId: string, id: string) {
    // Public deletes must be atomic across the entry, event/task links and history.
    // Internal callers that already own a transaction use deleteEntryWithClient.
    return this.prisma.$transaction((tx) => this.deleteEntryWithClient(tx, userId, id));
  }

  async history(userId: string, entryId: string) {
    await this.getEntry(userId, entryId);
    return this.prisma.schedule_history.findMany({ where: { calendar_entry_id: entryId }, orderBy: { created_at: 'desc' } });
  }

  /**
   * C-010 — Undo the last change to a calendar entry.
   *
   * The schedule_history row written by the last MOVE/UPDATE already carries the
   * previous state, so undo is a restore, not a guess: title, type, time and
   * location go back to what they were, the event mirror follows, and the undo
   * itself is recorded as an UNDO row. That last part is what makes a second
   * undo without a new change refuse instead of toggling the entry forever.
   */
  async undoLastChange(userId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM calendar_entries WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.calendar_entries.findFirst({
        where: { id, calendars: { user_id: userId }, deleted_at: null },
      });
      if (!current) throw AppError.notFound('CalendarEntry', id);

      const last = await tx.schedule_history.findFirst({
        where: { calendar_entry_id: id },
        orderBy: { created_at: 'desc' },
      });
      const previous = last?.previous_state as
        | { title?: string; entry_type?: calendar_entries['entry_type']; start_at?: string; end_at?: string; location?: string | null }
        | null
        | undefined;
      if (!last || last.action === 'UNDO' || last.action === 'CREATE' || last.action === 'DELETE' || !previous) {
        throw AppError.validation('Nothing to undo for this entry', {
          entry_id: id,
          last_action: last?.action ?? null,
        });
      }

      const restored = await tx.calendar_entries.update({
        where: { id },
        data: {
          ...(previous.title !== undefined ? { title: previous.title } : {}),
          ...(previous.entry_type !== undefined ? { entry_type: previous.entry_type } : {}),
          ...(previous.start_at ? { start_at: new Date(previous.start_at) } : {}),
          ...(previous.end_at ? { end_at: new Date(previous.end_at) } : {}),
          ...(previous.location !== undefined ? { location: previous.location } : {}),
        },
      });
      await tx.events.updateMany({
        where: { calendar_entry_id: id },
        data: {
          title: restored.title,
          location: restored.location,
          start_at: restored.start_at,
          end_at: restored.end_at,
        },
      });
      await tx.schedule_history.create({
        data: {
          calendar_entry_id: id,
          action: 'UNDO',
          previous_state: this.snapshot(current),
          new_state: this.snapshot(restored),
          origin: 'user',
        },
      });
    });
    return this.getEntry(userId, id);
  }

  // ---------- Planning profiles ----------
  async listProfiles(userId: string) {
    const profiles = await this.prisma.planning_profiles.findMany({
      where: { user_id: userId },
      orderBy: [{ is_active: 'desc' }, { created_at: 'desc' }],
      include: { planning_methods: true, planning_rules: true, autonomy_policies: true },
    });
    return profiles.map((p) => this.serializeProfile(p));
  }

  async createProfile(userId: string, dto: z.infer<typeof PlanningProfileCreateSchema>) {
    return this.prisma.$transaction(async (tx) => {
      // A new profile inherits the methods of the active one when the caller did
      // not send any. Creating «ساعت کاری» used to leave the fresh profile with
      // no methods at all, so the user's chosen planning method vanished.
      const previous = await tx.planning_profiles.findFirst({
        where: { user_id: userId, is_active: true },
        include: { planning_methods: true },
      });
      // `is_active` is part of the create contract: a caller that creates the
      // working-hours rule and asks for it to be active must not have to PATCH
      // afterwards (the DTO accepted the field and silently dropped it).
      if (dto.is_active === true) {
        await tx.planning_profiles.updateMany({ where: { user_id: userId, is_active: true }, data: { is_active: false } });
      }
      const profile = await tx.planning_profiles.create({
        data: { user_id: userId, name: dto.name, version: 1, is_active: dto.is_active === true },
      });
      const methods = dto.methods ?? previous?.planning_methods ?? [];
      if (methods.length) {
        await tx.planning_methods.createMany({
          data: methods.map((m) => ({
            profile_id: profile.id,
            // Guaranteed by the schema's refine (see above).
            method_type: (m.type ?? m.method_type)!,
            is_enabled: m.is_enabled ?? true,
            configuration: m.configuration ?? {},
          })),
        });
      }
      if (dto.rules?.length) {
        await tx.planning_rules.createMany({
          data: dto.rules.map((r) => ({ profile_id: profile.id, rule_type: r.rule_type, rule_value: r.rule_value })),
        });
      }
      if (dto.autonomy_policies?.length) {
        await tx.autonomy_policies.createMany({
          data: dto.autonomy_policies.map((a) => ({ profile_id: profile.id, change_type: a.change_type, autonomy_level: a.autonomy_level })),
        });
      }
      const full = await tx.planning_profiles.findUnique({
        where: { id: profile.id },
        include: { planning_methods: true, planning_rules: true, autonomy_policies: true },
      });
      if (!full) throw AppError.notFound('PlanningProfile', profile.id);
      return this.serializeProfile(full);
    });
  }

  /**
   * Remove a planning profile (its methods, rules and autonomy policies go with it
   * via cascade). The active profile cannot be deleted: the engine always needs one
   * to read its method and autonomy from — activate another profile first.
   */
  async deleteProfile(userId: string, id: string) {
    const profile = await this.prisma.planning_profiles.findFirst({ where: { id, user_id: userId } });
    if (!profile) throw AppError.notFound('PlanningProfile', id);
    if (profile.is_active) {
      throw new AppError('CONFLICT_STATUS', 'the active planning profile cannot be deleted', 409, {
        reason: 'ACTIVE_PROFILE',
      });
    }
    await this.prisma.planning_profiles.delete({ where: { id } });
    return { deleted: true };
  }

  async updateProfile(userId: string, id: string, dto: z.infer<typeof PlanningProfileUpdateSchema>) {
    const profile = await this.prisma.planning_profiles.findFirst({ where: { id, user_id: userId } });
    if (!profile) throw AppError.notFound('PlanningProfile', id);
    return this.prisma.$transaction(async (tx) => {
      if (dto.is_active === true) {
        await tx.planning_profiles.updateMany({ where: { user_id: userId, is_active: true }, data: { is_active: false } });
      }
      // A list replaces the stored one: merging would make removing a method
      // impossible, and «روش من» is a choice, not a set of additions.
      if (dto.methods !== undefined) {
        await tx.planning_methods.deleteMany({ where: { profile_id: id } });
        if (dto.methods.length) {
          await tx.planning_methods.createMany({
            data: dto.methods.map((m) => ({
              profile_id: id,
              // The schema's refine guarantees one of the two names is present;
              // TypeScript cannot see through a zod refinement.
              method_type: (m.type ?? m.method_type)!,
              is_enabled: m.is_enabled ?? true,
              configuration: m.configuration ?? {},
            })),
          });
        }
      }
      if (dto.rules !== undefined) {
        await tx.planning_rules.deleteMany({ where: { profile_id: id } });
        if (dto.rules.length) {
          await tx.planning_rules.createMany({
            data: dto.rules.map((r) => ({ profile_id: id, rule_type: r.rule_type, rule_value: r.rule_value })),
          });
        }
      }
      if (dto.autonomy_policies !== undefined) {
        await tx.autonomy_policies.deleteMany({ where: { profile_id: id } });
        if (dto.autonomy_policies.length) {
          await tx.autonomy_policies.createMany({
            data: dto.autonomy_policies.map((a) => ({
              profile_id: id,
              change_type: a.change_type,
              autonomy_level: a.autonomy_level,
            })),
          });
        }
      }
      const updated = await tx.planning_profiles.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
          // Optimistic concurrency: a client that read version N and wrote back
          // must not silently overwrite someone else's change.
          version: { increment: 1 },
        },
        include: { planning_methods: true, planning_rules: true, autonomy_policies: true },
      });
      return this.serializeProfile(updated);
    });
  }

  async activeProfile(userId: string) {
    return this.prisma.planning_profiles.findFirst({
      where: { user_id: userId, is_active: true },
      include: { planning_methods: true, planning_rules: true, autonomy_policies: true },
    });
  }

  /**
   * P0 — the pattern belongs to the caller. Without `user_id` this endpoint wrote
   * a row that was global: any account could reference it by id.
   */
  async createRecurrencePattern(userId: string, dto: z.infer<typeof RecurrencePatternCreateSchema>) {
    return this.prisma.recurrence_patterns.create({
      data: {
        user_id: userId,
        pattern_type: dto.pattern_type,
        rule: dto.rule,
        start_date: dto.start_date,
        end_date: dto.end_date ?? null,
      },
    });
  }

  private serializeProfile(
    p: Prisma.planning_profilesGetPayload<{
      include: { planning_methods: true; planning_rules: true; autonomy_policies: true };
    }>,
  ) {
    return {
      id: p.id,
      name: p.name,
      version: p.version,
      is_active: p.is_active,
      methods: p.planning_methods.map((m) => ({ method_type: m.method_type, is_enabled: m.is_enabled, configuration: m.configuration })),
      rules: p.planning_rules.map((r) => ({ rule_type: r.rule_type, rule_value: r.rule_value })),
      autonomy_policies: p.autonomy_policies.map((a) => ({ change_type: a.change_type, autonomy_level: a.autonomy_level })),
    };
  }

  private snapshot(e: calendar_entries) {
    return {
      title: e.title,
      entry_type: e.entry_type,
      start_at: e.start_at,
      end_at: e.end_at,
      location: e.location ?? null,
    };
  }
}