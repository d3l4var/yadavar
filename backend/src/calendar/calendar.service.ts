import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type calendar_entries } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { dateToDay, dayToJalaali, jalaaliYearBuckets, jalaaliYearOf, jalaaliYearRange } from './persian-calendar';
import { LabelsService } from '../labels/labels.service';
import { resolveLimit } from '../common/pagination';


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
  listCalendars(userId: string) {
    return this.prisma.calendars.findMany({ where: { user_id: userId }, orderBy: { created_at: 'asc' } });
  }

  async createCalendar(userId: string, dto: { name: string; timezone?: string; default_view?: string }) {
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    return this.prisma.calendars.create({
      data: { user_id: userId, name: dto.name, timezone: dto.timezone ?? user?.timezone ?? 'Asia/Tehran', default_view: dto.default_view ?? 'week' },
    });
  }

  async assertCalendar(userId: string, calendarId: string) {
    const cal = await this.prisma.calendars.findFirst({ where: { id: calendarId, user_id: userId } });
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
    await this.getEntry(userId, entryId);
    if (entityType === 'TASK') {
      const task = await this.prisma.tasks.findFirst({ where: { id: entityId, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', entityId);
      await this.prisma.tasks.update({ where: { id: entityId }, data: { scheduled_slot_id: entryId } });
    } else {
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

  /** Detach a task or note from a block (the item itself is untouched). */
  async detachItem(userId: string, entryId: string, entityType: 'TASK' | 'NOTE', entityId: string) {
    await this.getEntry(userId, entryId);
    if (entityType === 'TASK') {
      const task = await this.prisma.tasks.findFirst({ where: { id: entityId, user_id: userId } });
      if (!task) throw AppError.notFound('Task', entityId);
      if (task.scheduled_slot_id === entryId) {
        await this.prisma.tasks.update({ where: { id: entityId }, data: { scheduled_slot_id: null } });
      }
    } else {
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
  async summary(userId: string, q: Record<string, string | undefined>) {
    const view = (q.view ?? 'month') as 'month' | 'season' | 'year';
    if (!['month', 'season', 'year'].includes(view)) throw AppError.validation('view must be month, season or year');

    const anchor = q.anchor ? new Date(q.anchor) : new Date();
    if (Number.isNaN(anchor.getTime())) throw AppError.validation('anchor must be an ISO date');
    const hemisphere: 'north' | 'south' = q.hemisphere === 'south' ? 'south' : 'north';

    // The year view can follow the user's own calendar. A Persian label on a
    // Gregorian bucket produced a grid that began at دی and wrapped: the months
    // were chronological, but not in the user's order.
    const persianYear = view === 'year' && q.calendar === 'persian' ? jalaaliYearOf(anchor) : null;
    const gregorianRange = persianYear ? null : rangeForView(view, anchor, hemisphere);
    const persianRange = persianYear ? jalaaliYearRange(persianYear) : null;
    const start = (persianRange ?? gregorianRange)!.start;
    const end = (persianRange ?? gregorianRange)!.end;
    const label = persianYear ? String(persianYear) : gregorianRange!.label;
    // Overlap, not containment — an entry spanning the range boundary counts.
    const rows = await this.prisma.calendar_entries.findMany({
      where: { calendars: { user_id: userId }, deleted_at: null, start_at: { lt: end }, end_at: { gt: start } },
      select: { id: true, entry_type: true, title: true, start_at: true, end_at: true, all_day: true },
      orderBy: { start_at: 'asc' },
    });

    // Bucket granularity: days for a month, months for a season or a year — and
    // Jalaali months when the caller asked for the Persian year.
    const bucketKey = (d: Date) => {
      if (view === 'month') return d.toISOString().slice(0, 10);
      if (!persianYear) return d.toISOString().slice(0, 7);
      const j = dayToJalaali(dateToDay(d));
      return `${j.jy}-${String(j.jm).padStart(2, '0')}`;
    };

    const buckets = new Map<
      string,
      {
        key: string;
        starts_at?: string;
        entry_count: number;
        busy_minutes: number;
        by_type: Record<string, number>;
        ranges: Array<{ start: string; end: string; title: string; all_day: boolean }>;
      }
    >();
    const ensure = (key: string) => {
      if (!buckets.has(key)) buckets.set(key, { key, entry_count: 0, busy_minutes: 0, by_type: {}, ranges: [] });
      return buckets.get(key)!;
    };

    // Pre-create empty buckets so the UI can render a full grid.
    if (persianYear) {
      for (const bucket of jalaaliYearBuckets(persianYear)) {
        buckets.set(bucket.key, { key: bucket.key, starts_at: bucket.starts_at, entry_count: 0, busy_minutes: 0, by_type: {}, ranges: [] });
      }
    } else if (view === 'month') {
      for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86_400_000)) ensure(bucketKey(d));
    } else {
      const months = view === 'year' ? 12 : 3;
      for (let i = 0; i < months; i++) {
        ensure(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
      }
    }

    let totalMinutes = 0;
    const byType: Record<string, number> = {};
    const daysWithEntries = new Set<string>();
    const DAY = 86_400_000;
    const utcDayStart = (ms: number) => {
      const d = new Date(ms);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    };

    for (const row of rows) {
      // All-day entries are day-level commitments (goals), not clock-time
      // occupancy. Keep them in commitment counts and ranges, but do not let
      // their 24h-per-day storage interval inflate the calendar's busy capacity.
      const minutes = row.all_day
        ? 0
        : Math.max(0, Math.round((row.end_at.getTime() - row.start_at.getTime()) / 60000));
      totalMinutes += minutes;
      byType[row.entry_type] = (byType[row.entry_type] ?? 0) + 1;

      // A multi-day entry belongs to EVERY day it covers, not only its first
      // day — otherwise a Fri→Mon block vanishes from Sat/Sun/Mon. Busy time is
      // split per day so a 3-day block does not report 72h on one cell, and the
      // day slices are folded into the view's own granularity (a day for month,
      // a month for season/year) so no bucket outside the view is ever created.
      const from = Math.max(row.start_at.getTime(), start.getTime());
      const to = Math.min(row.end_at.getTime(), end.getTime());
      const perBucket = new Map<string, { minutes: number; start: number; end: number }>();
      for (let cursor = utcDayStart(from); cursor < to; cursor += DAY) {
        const next = cursor + DAY;
        const sliceStart = Math.max(from, cursor);
        const sliceEnd = Math.min(to, next);
        const key = bucketKey(new Date(cursor));
        const acc = perBucket.get(key) ?? { minutes: 0, start: sliceStart, end: sliceEnd };
        if (!row.all_day) acc.minutes += Math.round(Math.max(0, sliceEnd - sliceStart) / 60000);
        acc.start = Math.min(acc.start, sliceStart);
        acc.end = Math.max(acc.end, sliceEnd);
        perBucket.set(key, acc);
        daysWithEntries.add(new Date(cursor).toISOString().slice(0, 10));
      }
      for (const [key, acc] of perBucket) {
        const bucket = ensure(key);
        bucket.entry_count += 1;
        bucket.by_type[row.entry_type] = (bucket.by_type[row.entry_type] ?? 0) + 1;
        bucket.busy_minutes += acc.minutes;
        // Keep a few concrete time ranges so every view can show *when* things happen.
        // `all_day` travels with the range: an all-day entry is stored as UTC
        // midnights, which in Tehran print as «03:30–03:30». The view says
        // «تمام روز» instead of a clock time the entry never had.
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
      label,
      season: seasonFor(anchor, hemisphere),
      hemisphere,
      range: { start: start.toISOString(), end: end.toISOString() },
      buckets: [...buckets.values()],
      totals: {
        entry_count: rows.length,
        busy_minutes: totalMinutes,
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

    const anchor = q.anchor ? new Date(q.anchor) : new Date();
    if (Number.isNaN(anchor.getTime())) throw AppError.validation('anchor must be an ISO date');
    const hemisphere: 'north' | 'south' = q.hemisphere === 'south' ? 'south' : 'north';

    // Same period resolution as summary(), including the Persian year: a goal
    // section that silently switched to Gregorian months would answer a
    // different question than the grid above it.
    const persianYear = view === 'year' && q.calendar === 'persian' ? jalaaliYearOf(anchor) : null;
    const gregorianRange = persianYear ? null : rangeForView(view, anchor, hemisphere);
    const persianRange = persianYear ? jalaaliYearRange(persianYear) : null;
    const start = (persianRange ?? gregorianRange)!.start;
    const end = (persianRange ?? gregorianRange)!.end;
    const label = persianYear ? String(persianYear) : gregorianRange!.label;

    // Overlap, not containment — a goal that ends mid-month is still this month's.
    const rows = await this.prisma.calendar_entries.findMany({
      where: { calendars: { user_id: userId }, deleted_at: null, all_day: true, start_at: { lt: end }, end_at: { gt: start } },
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
      label,
      range: { start: start.toISOString(), end: end.toISOString() },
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

  async createEntry(userId: string, dto: z.infer<typeof CalendarEntryCreateSchema>) {
    await this.assertCalendar(userId, dto.calendar_id);
    if (dto.end_at < dto.start_at) throw AppError.validation('end_at must be >= start_at');
    const row = await this.prisma.calendar_entries.create({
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
    await this.labels.assignMany(userId, dto.label_ids, 'CALENDAR_ENTRY', row.id);
    await this.prisma.schedule_history.create({
      data: { calendar_entry_id: row.id, action: 'CREATE', new_state: this.snapshot(row), origin: 'user' },
    });
    return this.getEntry(userId, row.id);
  }

  async updateEntry(
    userId: string,
    id: string,
    dto: z.infer<typeof CalendarEntryUpdateSchema>,
    origin: 'user' | 'planning_engine' | 'automation' = 'user',
  ) {
    const current = await this.getEntry(userId, id);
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

    const updated = await this.prisma.calendar_entries.update({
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
    await this.labels.replaceMany(userId, dto.label_ids, 'CALENDAR_ENTRY', id);
    // The event mirrors its block one way (event -> block), but editing the block
    // from the calendar must not leave the event showing the old title/time:
    // push the shared fields back onto any event that points at this block.
    await this.prisma.events.updateMany({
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
    await this.prisma.schedule_history.create({
      data: {
        calendar_entry_id: id,
        action: timeChanged ? 'MOVE' : 'UPDATE',
        previous_state: this.snapshot(current),
        new_state: this.snapshot(updated),
        origin,
      },
    });
    return this.getEntry(userId, id);
  }

  async deleteEntry(userId: string, id: string) {
    const current = await this.getEntry(userId, id);
    await this.prisma.calendar_entries.update({ where: { id }, data: { deleted_at: new Date() } });
    // Links pointing at the removed block are dead now: an event would hide its
    // add-to-calendar action until an edit cleared the id, and a task stayed
    // SCHEDULED with a slot that no longer exists.
    await this.prisma.events.updateMany({ where: { calendar_entry_id: id }, data: { calendar_entry_id: null } });
    const scheduled = await this.prisma.tasks.findMany({
      where: { scheduled_slot_id: id },
      select: { id: true, status: true },
    });
    if (scheduled.length) {
      await this.prisma.tasks.updateMany({ where: { scheduled_slot_id: id }, data: { scheduled_slot_id: null } });
      const backToReady = scheduled.filter((task) => task.status === 'SCHEDULED').map((task) => task.id);
      if (backToReady.length) {
        await this.prisma.tasks.updateMany({ where: { id: { in: backToReady } }, data: { status: 'READY' } });
      }
    }
    await this.prisma.schedule_history.create({
      data: { calendar_entry_id: id, action: 'DELETE', previous_state: this.snapshot(current), origin: 'user' },
    });
    return { deleted: true };
  }

  async history(userId: string, entryId: string) {
    await this.getEntry(userId, entryId);
    return this.prisma.schedule_history.findMany({ where: { calendar_entry_id: entryId }, orderBy: { created_at: 'desc' } });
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