import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { decideChangeSetStatus } from './autonomy';

export const GenerateChangeSetSchema = z.object({
  trigger_type: z.enum(['DELAY', 'CANCEL', 'RESCHEDULE', 'CAPACITY_CHANGE', 'USER_REQUEST']),
  context: z
    .object({
      delayed_entry_id: z.string().uuid().optional(),
      delay_minutes: z.number().int().positive().optional(),
      energy_level: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
      days_ahead: z.number().int().min(1).max(14).optional(),
    })
    .optional(),
});

export const ApproveChangeSetSchema = z.object({ approved_changes: z.array(z.string().uuid()).optional() });

@Injectable()
export class PlanningService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- Change Set generation ----------
  async generateChangeSet(userId: string, dto: any) {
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

    const items: any[] = [];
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
      items.push({
        change_type: 'MOVE',
        target_entity_type: 'CALENDAR_ENTRY',
        target_entity_id: entry.id,
        from_state: { start_at: entry.start_at.toISOString(), end_at: entry.end_at.toISOString() },
        to_state: { start_at: newStart.toISOString(), end_at: newEnd.toISOString() },
        reason: conflict
          ? `تأخیر ${delayMinutes} دقیقه‌ای؛ جابه‌جایی با «${conflict.title}» هم‌پوشانی دارد و نیاز به بررسی دارد`
          : `تأخیر ${delayMinutes} دقیقه‌ای شناسایی شد؛ فعالیت شناور «${entry.title}» جابه‌جا می‌شود`,
        confidence: conflict ? 0.55 : 0.9,
        impact_level: conflict ? 'MEDIUM' : 'LOW',
        autonomy: level,
      });
      if (items.length >= 5) break;
    }

    const status = decideChangeSetStatus(items.map((i) => i.autonomy));

    const changeSet = await this.prisma.change_sets.create({
      data: {
        user_id: userId,
        trigger_type: dto.trigger_type,
        status: status as any,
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
      where: { user_id: userId, ...(status ? { status: status as any } : {}) },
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
      for (const item of selected) {
        if (item.target_entity_type !== 'CALENDAR_ENTRY') continue;
        const entry = await tx.calendar_entries.findUnique({ where: { id: item.target_entity_id } });
        if (!entry || entry.deleted_at) continue;
        const from: any = item.from_state;
        // Optimistic concurrency: refuse to apply a proposal over a newer edit.
        if (from?.start_at && new Date(from.start_at).getTime() !== entry.start_at.getTime()) {
          throw AppError.conflictTime('Calendar entry changed after the change set was proposed', {
            entry_id: entry.id,
            change_set_id: cs.id,
          });
        }
        const to: any = item.to_state;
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
            previous_state: item.from_state as any,
            new_state: item.to_state as any,
            origin: 'planning_engine',
          },
        });
        void updated;
      }
      await tx.change_sets.update({
        where: { id },
        data: { status: 'APPLIED', decided_at: new Date(), applied_at: new Date() },
      });
    });
    return this.getChangeSet(userId, id);
  }

  async reject(userId: string, id: string) {
    const cs = await this.prisma.change_sets.findFirst({ where: { id, user_id: userId } });
    if (!cs) throw AppError.notFound('ChangeSet', id);
    await this.prisma.change_sets.update({ where: { id }, data: { status: 'REJECTED', decided_at: new Date() } });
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
    if ((cs.impact_analysis as any)?.undone) {
      throw new AppError('CONFLICT_STATUS', 'Change set has already been undone', 409);
    }

    await this.prisma.$transaction(async (tx) => {
      for (const item of cs.change_set_items) {
        if (item.target_entity_type !== 'CALENDAR_ENTRY') continue;
        const entry = await tx.calendar_entries.findUnique({ where: { id: item.target_entity_id } });
        if (!entry || entry.deleted_at) continue;
        const from: any = item.from_state;
        await tx.calendar_entries.update({
          where: { id: entry.id },
          data: { start_at: new Date(from.start_at), end_at: new Date(from.end_at), origin: 'automation' },
        });
        await tx.schedule_history.create({
          data: {
            calendar_entry_id: entry.id,
            change_set_id: cs.id,
            action: 'UNDO',
            previous_state: item.to_state as any,
            new_state: item.from_state as any,
            origin: 'automation',
          },
        });
      }
      const impact: any = cs.impact_analysis ?? {};
      await tx.change_sets.update({
        where: { id },
        data: { impact_analysis: { ...impact, undone: true, undone_at: new Date().toISOString() } },
      });
    });
    return this.getChangeSet(userId, id);
  }

  // ---------- Context snapshot (F09/F14) ----------
  async context(userId: string, q: Record<string, string | undefined>) {
    const now = new Date();
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);

    const [urgent, upcoming, todayEntries, energyCounts] = await Promise.all([
      this.prisma.tasks.count({
        where: { user_id: userId, deleted_at: null, status: { in: ['READY', 'INBOX', 'SCHEDULED', 'IN_PROGRESS'] }, due_date: { lte: endOfDay } },
      }),
      this.prisma.tasks.findMany({
        where: { user_id: userId, deleted_at: null, due_date: { not: null, gte: now }, status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] } },
        orderBy: { due_date: 'asc' },
        take: 5,
      }),
      this.prisma.calendar_entries.findMany({
        where: { calendars: { user_id: userId }, deleted_at: null, start_at: { gte: new Date(now.setHours(0, 0, 0, 0)), lte: endOfDay } },
        orderBy: { start_at: 'asc' },
      }),
      this.prisma.tasks.groupBy({
        by: ['energy_level'],
        where: { user_id: userId, deleted_at: null, status: { in: ['INBOX', 'READY'] } },
        _count: { _all: true },
      }),
    ]);

    const busyMinutes = todayEntries.reduce((sum, e) => sum + Math.max(0, (e.end_at.getTime() - e.start_at.getTime()) / 60000), 0);
    const dayMinutes = 16 * 60;
    return {
      time_context: {
        current_time: now.toISOString(),
        time_of_day: now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening',
        day_of_week: now.getDay(),
        timezone: user?.timezone ?? 'Asia/Tehran',
      },
      energy_context: { current_energy_level: q.energy_level?.toUpperCase() ?? null },
      priority_context: {
        urgent_tasks_count: urgent,
        upcoming_deadlines: upcoming.map((t) => ({ id: t.id, title: t.title, due_date: t.due_date })),
      },
      environment_context: { location: q.location ?? null },
      capacity_context: {
        free_minutes_today: Math.max(0, dayMinutes - busyMinutes),
        busy_minutes_today: Math.round(busyMinutes),
        today_entries: todayEntries.length,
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

  private serialize(cs: any) {
    return {
      change_set_id: cs.id,
      status: cs.status,
      trigger_type: cs.trigger_type,
      impact_analysis: cs.impact_analysis,
      created_at: cs.created_at,
      decided_at: cs.decided_at,
      applied_at: cs.applied_at,
      changes: (cs.change_set_items ?? []).map((i: any) => ({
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
