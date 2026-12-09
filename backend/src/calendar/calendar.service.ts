import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { LabelsService } from '../labels/labels.service';
import { resolveLimit } from '../common/pagination';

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
  location: z.string().max(200).nullable().optional(),
  entry_type: z.enum(['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'PROTECTED_TIME', 'SHARED_COMMITMENT']).optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  requires_confirmation: z.boolean().optional(),
});

export const PlanningProfileCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  methods: z
    .array(
      z.object({
        type: z.enum(['TIME_BLOCKING', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED', 'FLEXIBLE']),
        is_enabled: z.boolean().optional(),
        configuration: z.record(z.any()).optional(),
      }),
    )
    .optional(),
  rules: z.array(z.object({ rule_type: z.enum(['FIXED_NON_MOVABLE', 'DAILY_FLOATING', 'FREE_TIME_PROTECTED', 'REST_INCLUDED', 'DAILY_REVIEW']), rule_value: z.record(z.any()) })).optional(),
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
});

export const RecurrencePatternCreateSchema = z.object({
  pattern_type: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM']),
  rule: z.record(z.any()),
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
        ...(q.entry_type ? { entry_type: q.entry_type as any } : {}),
        ...(q.start_date || q.end_date
          ? {
              start_at: {
                ...(q.start_date ? { gte: new Date(q.start_date) } : {}),
                ...(q.end_date ? { lte: new Date(q.end_date) } : {}),
              },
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
    return rows.map((r) => ({ ...r, labels: labelMap.get(r.id) ?? [] }));
  }

  async getEntry(userId: string, id: string) {
    const row = await this.prisma.calendar_entries.findFirst({
      where: { id, calendars: { user_id: userId }, deleted_at: null },
    });
    if (!row) throw AppError.notFound('CalendarEntry', id);
    const labelMap = await this.labels.labelsFor('CALENDAR_ENTRY', [id]);
    return { ...row, labels: labelMap.get(id) ?? [] };
  }

  async createEntry(userId: string, dto: any) {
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

  async updateEntry(userId: string, id: string, dto: any, origin: 'user' | 'planning_engine' | 'automation' = 'user') {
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
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.entry_type !== undefined ? { entry_type: dto.entry_type } : {}),
      },
    });
    await this.labels.replaceMany(userId, dto.label_ids, 'CALENDAR_ENTRY', id);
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

  async createProfile(userId: string, dto: any) {
    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.planning_profiles.create({ data: { user_id: userId, name: dto.name, version: 1, is_active: false } });
      if (dto.methods?.length) {
        await tx.planning_methods.createMany({
          data: dto.methods.map((m: any) => ({
            profile_id: profile.id,
            method_type: m.type,
            is_enabled: m.is_enabled ?? true,
            configuration: m.configuration ?? {},
          })),
        });
      }
      if (dto.rules?.length) {
        await tx.planning_rules.createMany({
          data: dto.rules.map((r: any) => ({ profile_id: profile.id, rule_type: r.rule_type, rule_value: r.rule_value })),
        });
      }
      if (dto.autonomy_policies?.length) {
        await tx.autonomy_policies.createMany({
          data: dto.autonomy_policies.map((a: any) => ({ profile_id: profile.id, change_type: a.change_type, autonomy_level: a.autonomy_level })),
        });
      }
      const full = await tx.planning_profiles.findUnique({
        where: { id: profile.id },
        include: { planning_methods: true, planning_rules: true, autonomy_policies: true },
      });
      return this.serializeProfile(full);
    });
  }

  async updateProfile(userId: string, id: string, dto: any) {
    const profile = await this.prisma.planning_profiles.findFirst({ where: { id, user_id: userId } });
    if (!profile) throw AppError.notFound('PlanningProfile', id);
    return this.prisma.$transaction(async (tx) => {
      if (dto.is_active === true) {
        await tx.planning_profiles.updateMany({ where: { user_id: userId, is_active: true }, data: { is_active: false } });
      }
      const updated = await tx.planning_profiles.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.is_active !== undefined ? { is_active: dto.is_active } : {}),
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

  async createRecurrencePattern(dto: any) {
    return this.prisma.recurrence_patterns.create({
      data: {
        pattern_type: dto.pattern_type,
        rule: dto.rule,
        start_date: dto.start_date,
        end_date: dto.end_date ?? null,
      },
    });
  }

  private serializeProfile(p: any) {
    return {
      id: p.id,
      name: p.name,
      version: p.version,
      is_active: p.is_active,
      methods: p.planning_methods.map((m: any) => ({ method_type: m.method_type, is_enabled: m.is_enabled, configuration: m.configuration })),
      rules: p.planning_rules.map((r: any) => ({ rule_type: r.rule_type, rule_value: r.rule_value })),
      autonomy_policies: p.autonomy_policies.map((a: any) => ({ change_type: a.change_type, autonomy_level: a.autonomy_level })),
    };
  }

  private snapshot(e: any) {
    return {
      title: e.title,
      entry_type: e.entry_type,
      start_at: e.start_at,
      end_at: e.end_at,
      location: e.location ?? null,
    };
  }
}
