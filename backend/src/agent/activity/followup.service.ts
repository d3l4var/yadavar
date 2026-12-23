import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { TasksService } from '../../tasks/tasks.service';
import { NotesService } from '../../notes/notes.service';
import { CalendarService } from '../../calendar/calendar.service';
import {
  ENERGY_OPTIONS,
  GAP_SPECS,
  PRIORITY_OPTIONS,
  entryGaps,
  noteGaps,
  taskGaps,
  type GapCandidate,
  type GapField,
} from './detail-rules';

export type GapEntityType = 'TASK' | 'CALENDAR_ENTRY' | 'NOTE';

export interface FollowupView {
  id: string;
  entity_type: GapEntityType;
  entity_id: string;
  entity_title: string;
  field: GapField;
  question_key: string;
  source: string;
  asked_at: string;
  kind: string;
  options: Array<{ value: string; label?: string }>;
}

/** Background scan window and budgets — the defaults from the spec (§7). */
const WINDOW_DAYS = 7;
const PER_USER_PER_SWEEP = 5;
const LIST_LIMIT = 5;
const STALE_MS = 14 * 86_400_000;

const QUESTION_TITLES: Record<string, string> = {
  when: 'این کار چه زمانی انجام شود؟',
  duration: 'این کار چقدر وقت می‌برد؟',
  energy: 'چقدر انرژی لازم دارد؟',
  priority: 'چقدر مهم است؟',
  context: 'کجا یا در چه موقعیتی انجام می‌شود؟',
  title: 'عنوان یادداشت چه باشد؟',
  folder: 'در کدام پوشه باشد؟',
  location: 'کجا برگزار می‌شود؟',
  description: 'توضیح کوتاهی بنویسید.',
};

/**
 * Detail follow-ups — remembering what is missing and asking for it in the bell.
 *
 * Three surfaces share one table (`activity_detail_gaps`):
 *   * the sweep (`sweep()`, the `followups` tick job) scans the last week's
 *     entities, records the missing main details as OPEN gaps and drops a
 *     DETAIL_REQUEST notification per gap;
 *   * `list()` is what the bell/assistant card renders, re-checking each gap
 *     against the entity so a detail filled elsewhere settles itself;
 *   * `answer()` / `dismiss()` apply the answer through the entity's own service
 *     (so ownership and validation are the same as direct editing).
 *
 * A gap is asked once: the unique (entity, field) row is never re-created, and
 * dismissing is final for that field on that entity.
 */
@Injectable()
export class FollowupService {
  private readonly logger = new Logger(FollowupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly calendar: CalendarService,
  ) {}

  /** Tick job — record missing main details for the week's entities. */
  async sweep(now: Date = new Date()): Promise<{ entities: number; created: number; notifications: number }> {
    const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
    const createdPerUser = new Map<string, number>();
    const budgetLeft = (userId: string) => (createdPerUser.get(userId) ?? 0) < PER_USER_PER_SWEEP;
    let entities = 0;
    let created = 0;
    let notifications = 0;

    const record = async (userId: string, entityType: GapEntityType, entityId: string, candidates: GapCandidate[]) => {
      if (!candidates.length) return;
      entities += 1;
      if (!budgetLeft(userId)) return;
      const existing = await this.prisma.activity_detail_gaps.findMany({
        where: {
          user_id: userId,
          entity_type: entityType,
          entity_id: entityId,
          field: { in: candidates.map((candidate) => candidate.field) },
        },
        select: { field: true },
      });
      const taken = new Set(existing.map((row) => row.field));
      for (const candidate of candidates) {
        if (taken.has(candidate.field) || !budgetLeft(userId)) continue;
        const gap = await this.prisma.activity_detail_gaps.create({
          data: {
            user_id: userId,
            entity_type: entityType,
            entity_id: entityId,
            field: candidate.field,
            source: 'SWEEP',
            status: 'OPEN',
            question_key: candidate.question_key,
          },
        });
        createdPerUser.set(userId, (createdPerUser.get(userId) ?? 0) + 1);
        created += 1;
        await this.notify(userId, gap.id, candidate.field, now);
        notifications += 1;
      }
    };

    const tasks = await this.prisma.tasks.findMany({
      where: {
        deleted_at: null,
        created_at: { gte: since },
        status: { notIn: ['COMPLETED', 'CANCELED', 'ARCHIVED'] },
      },
      select: {
        id: true,
        user_id: true,
        due_date: true,
        scheduled_slot_id: true,
        estimated_duration_minutes: true,
        energy_level: true,
        user_priority: true,
        context: true,
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    for (const task of tasks) await record(task.user_id, 'TASK', task.id, taskGaps(task));

    const notes = await this.prisma.notes.findMany({
      where: { archived_at: null, created_at: { gte: since } },
      select: { id: true, user_id: true, title: true, folder_id: true },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    for (const note of notes) await record(note.user_id, 'NOTE', note.id, noteGaps(note));

    const entries = await this.prisma.calendar_entries.findMany({
      where: {
        deleted_at: null,
        start_at: { gte: now },
        created_at: { gte: since },
        entry_type: { in: ['FIXED_COMMITMENT', 'FLEXIBLE_ACTIVITY', 'SHARED_COMMITMENT'] },
      },
      select: {
        id: true,
        entry_type: true,
        description: true,
        location: true,
        calendars: { select: { user_id: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    for (const entry of entries) {
      await record(entry.calendars.user_id, 'CALENDAR_ENTRY', entry.id, entryGaps(entry));
    }

    if (created) this.logger.log(`detail follow-ups: ${created} gap(s) across ${entities} entities`);
    return { entities, created, notifications };
  }

  /** What the bell and the assistant card show: open gaps whose detail is still missing. */
  async list(userId: string): Promise<FollowupView[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        entity_type: GapEntityType;
        entity_id: string;
        field: GapField;
        question_key: string;
        source: string;
        asked_at: Date;
        entity_title: string | null;
      }>
    >`
      SELECT g.id::text AS id, g.entity_type::text AS entity_type, g.entity_id::text AS entity_id,
             g.field, g.question_key, g.source, g.asked_at,
             COALESCE(t.title, n.title, ce.title) AS entity_title
      FROM activity_detail_gaps g
      LEFT JOIN tasks t ON g.entity_type = 'TASK' AND t.id = g.entity_id AND t.deleted_at IS NULL
      LEFT JOIN notes n ON g.entity_type = 'NOTE' AND n.id = g.entity_id AND n.archived_at IS NULL
      LEFT JOIN calendar_entries ce ON g.entity_type = 'CALENDAR_ENTRY' AND ce.id = g.entity_id AND ce.deleted_at IS NULL
      WHERE g.user_id = ${userId}::uuid AND g.status = 'OPEN'
      ORDER BY g.asked_at DESC
      LIMIT 25
    `;

    const now = Date.now();
    const folders =
      rows.some((row) => row.field === 'folder')
        ? await this.prisma.note_folders.findMany({ where: { user_id: userId }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 50 })
        : [];
    const views: FollowupView[] = [];
    for (const row of rows) {
      if (views.length >= LIST_LIMIT) break;
      const state = await this.gapState(userId, row.entity_type, row.entity_id, row.field);
      if (state !== 'open') {
        // Filled through another surface (or the entity is gone): settle the gap AND
        // close its DETAIL_REQUEST notification, or the bell would keep showing a
        // question nobody can answer any more.
        const settled = state === 'filled' ? 'ANSWERED' : 'DISMISSED';
        await this.settle(row.id, settled);
        await this.closeNotification(userId, row.id, state === 'filled' ? 'READ' : 'DISMISSED');
        continue;
      }
      if (now - new Date(row.asked_at).getTime() > STALE_MS) {
        await this.settle(row.id, 'DISMISSED');
        await this.closeNotification(userId, row.id, 'DISMISSED');
        continue;
      }
      const spec = GAP_SPECS[row.field];
      const options =
        spec.kind === 'folder'
          ? folders.map((folder) => ({ value: folder.id, label: folder.name }))
          : (spec.options ?? []).map((value) => ({ value }));
      views.push({
        id: row.id,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        entity_title: row.entity_title ?? '',
        field: row.field,
        question_key: row.question_key,
        source: row.source,
        asked_at: new Date(row.asked_at).toISOString(),
        kind: spec.kind,
        options,
      });
    }
    return views;
  }

  /** Apply the user's answer through the entity's own service. */
  async answer(userId: string, gapId: string, value: unknown) {
    const gap = await this.prisma.activity_detail_gaps.findFirst({ where: { id: gapId, user_id: userId, status: 'OPEN' } });
    if (!gap) throw AppError.notFound('Follow-up', gapId);
    const patch = this.patchFor(gap.field as GapField, value);
    await this.apply(userId, gap.entity_type as GapEntityType, gap.entity_id, patch);
    const settled = await this.prisma.activity_detail_gaps.update({
      where: { id: gap.id },
      data: { status: 'ANSWERED', settled_at: new Date() },
    });
    await this.closeNotification(userId, gap.id, 'READ');
    return { id: settled.id, status: 'ANSWERED', field: gap.field, entity_type: gap.entity_type, entity_id: gap.entity_id };
  }

  /**
   * An approved write proposal just created an entity: remember the main details
   * it still lacks (source CHAT) and ask for the top two in the bell. The chat may
   * be closed a second later; the missing details must outlive it.
   */
  async recordCreated(
    userId: string,
    entityType: GapEntityType,
    entityId: string,
    now: Date = new Date(),
  ): Promise<number> {
    let candidates: GapCandidate[] = [];
    if (entityType === 'TASK') {
      const task = await this.prisma.tasks.findFirst({
        where: { id: entityId, user_id: userId, deleted_at: null },
        select: {
          due_date: true,
          scheduled_slot_id: true,
          estimated_duration_minutes: true,
          energy_level: true,
          user_priority: true,
          context: true,
        },
      });
      if (task) candidates = taskGaps(task);
    } else if (entityType === 'NOTE') {
      const note = await this.prisma.notes.findFirst({
        where: { id: entityId, user_id: userId, archived_at: null },
        select: { title: true, folder_id: true },
      });
      if (note) candidates = noteGaps(note);
    } else {
      const entry = await this.prisma.calendar_entries.findFirst({
        where: { id: entityId, deleted_at: null, calendars: { user_id: userId } },
        select: { entry_type: true, description: true, location: true },
      });
      if (entry) candidates = entryGaps(entry);
    }
    let created = 0;
    for (const candidate of candidates.slice(0, 2)) {
      const existing = await this.prisma.activity_detail_gaps.findFirst({
        where: { user_id: userId, entity_type: entityType, entity_id: entityId, field: candidate.field },
      });
      if (existing) continue;
      const gap = await this.prisma.activity_detail_gaps.create({
        data: {
          user_id: userId,
          entity_type: entityType,
          entity_id: entityId,
          field: candidate.field,
          source: 'CHAT',
          status: 'OPEN',
          question_key: candidate.question_key,
        },
      });
      await this.notify(userId, gap.id, candidate.field, now);
      created += 1;
    }
    return created;
  }

  /** Never ask again for this field on this entity. */
  async dismiss(userId: string, gapId: string) {
    const gap = await this.prisma.activity_detail_gaps.findFirst({ where: { id: gapId, user_id: userId, status: 'OPEN' } });
    if (!gap) throw AppError.notFound('Follow-up', gapId);
    await this.prisma.activity_detail_gaps.update({ where: { id: gap.id }, data: { status: 'DISMISSED', settled_at: new Date() } });
    await this.closeNotification(userId, gap.id, 'DISMISSED');
    return { id: gap.id, status: 'DISMISSED', field: gap.field, entity_type: gap.entity_type, entity_id: gap.entity_id };
  }

  // ---------- internals ----------------------------------------------------

  private async apply(userId: string, entityType: GapEntityType, entityId: string, patch: Record<string, unknown>) {
    if (entityType === 'TASK') await this.tasks.update(userId, entityId, patch as never);
    else if (entityType === 'NOTE') await this.notes.update(userId, entityId, patch as never);
    else await this.calendar.updateEntry(userId, entityId, patch as never);
  }

  private async notify(userId: string, gapId: string, field: GapField, now: Date) {
    await this.prisma.notifications.create({
      data: {
        user_id: userId,
        notification_type: 'DETAIL_REQUEST',
        title: QUESTION_TITLES[field] ?? 'جزئیات ناقص',
        body: QUESTION_TITLES[field] ?? field,
        entity_type: 'ACTIVITY_GAP',
        entity_id: gapId,
        scheduled_at: now,
        sent_at: now,
        status: 'SENT',
      },
    });
  }

  private async closeNotification(userId: string, gapId: string, status: 'READ' | 'DISMISSED') {
    await this.prisma.notifications.updateMany({
      where: { user_id: userId, entity_type: 'ACTIVITY_GAP', entity_id: gapId, status: { in: ['PENDING', 'SENT'] } },
      data: { status, ...(status === 'READ' ? { read_at: new Date() } : { read_at: new Date() }) },
    });
  }

  private async settle(gapId: string, status: 'ANSWERED' | 'DISMISSED') {
    await this.prisma.activity_detail_gaps
      .update({ where: { id: gapId }, data: { status, settled_at: new Date() } })
      .catch(() => undefined);
  }

  /**
   * Re-check the live entity: 'open' (still missing), 'filled' (the detail exists
   * now) or 'gone' (the entity was deleted/archived).
   */
  private async gapState(
    userId: string,
    entityType: GapEntityType,
    entityId: string,
    field: GapField,
  ): Promise<'open' | 'filled' | 'gone'> {
    if (entityType === 'TASK') {
      const task = await this.prisma.tasks.findFirst({
        where: { id: entityId, user_id: userId, deleted_at: null },
        select: {
          due_date: true,
          scheduled_slot_id: true,
          estimated_duration_minutes: true,
          energy_level: true,
          user_priority: true,
          context: true,
        },
      });
      if (!task) return 'gone';
      return taskGaps(task).some((candidate) => candidate.field === field) ? 'open' : 'filled';
    }
    if (entityType === 'NOTE') {
      const note = await this.prisma.notes.findFirst({
        where: { id: entityId, user_id: userId, archived_at: null },
        select: { title: true, folder_id: true },
      });
      if (!note) return 'gone';
      return noteGaps(note).some((candidate) => candidate.field === field) ? 'open' : 'filled';
    }
    const entry = await this.prisma.calendar_entries.findFirst({
      where: { id: entityId, deleted_at: null, calendars: { user_id: userId } },
      select: { entry_type: true, description: true, location: true },
    });
    if (!entry) return 'gone';
    return entryGaps(entry).some((candidate) => candidate.field === field) ? 'open' : 'filled';
  }

  private patchFor(field: GapField, value: unknown): Record<string, unknown> {
    const text = (max: number, label: string) => {
      const parsed = z.string().trim().min(1).max(max).safeParse(typeof value === 'number' ? String(value) : value);
      if (!parsed.success) throw AppError.validation(`value must be 1..${max} characters (${label})`);
      return parsed.data;
    };
    switch (field) {
      case 'when': {
        const raw = typeof value === 'string' ? value.trim() : '';
        const date = new Date(raw);
        if (!raw || Number.isNaN(date.getTime())) throw AppError.validation('value must be an ISO date-time');
        return { due_date: date };
      }
      case 'duration': {
        const minutes = Number(value);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
          throw AppError.validation('value must be minutes between 1 and 1440');
        }
        return { estimated_duration_minutes: minutes };
      }
      case 'energy':
      case 'priority': {
        const choice = String(value).toUpperCase();
        const allowed = field === 'energy' ? ENERGY_OPTIONS : PRIORITY_OPTIONS;
        if (!allowed.includes(choice)) throw AppError.validation(`value must be one of ${allowed.join(', ')}`);
        return field === 'energy' ? { energy_level: choice } : { user_priority: choice };
      }
      case 'folder': {
        const parsed = z.string().uuid().safeParse(value);
        if (!parsed.success) throw AppError.validation('value must be a folder id');
        return { folder_id: parsed.data };
      }
      case 'title':
        return { title: text(500, 'title') };
      case 'location':
        return { location: text(200, 'location') };
      case 'description':
        return { description: text(2000, 'description') };
      default:
        return { context: text(100, 'context') };
    }
  }
}
