import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';

/** A-010 — after this many quiet days the Today page offers a gentle re-entry. */
export const REENTRY_AFTER_DAYS = 3;
/** The folder the daily note lives in (notes.service.ensureDailyFolder). */
const DAILY_FOLDER_NAME = 'یادداشت‌های روزانه';
const SUGGESTION_COUNT = 3;

export interface ReentrySuggestion {
  id: string;
  title: string;
  estimated_duration_minutes: number | null;
  status: string;
}

export interface ReentryReport {
  needs_reentry: boolean;
  days_away: number | null;
  last_activity_at: string | null;
  suggestions: ReentrySuggestion[];
}

/**
 * A-010 — Re-entry after an absence.
 *
 * The product promise is that a broken plan is a normal event, not a failure:
 * when the user comes back after quiet days the Today page says «welcome back»
 * and offers the smallest open tasks instead of a pile of overdue counters.
 *
 * What counts as activity: an execution event, a task, or a note. A brand-new
 * account has no activity at all and gets no card (there is nothing to re-enter).
 * The card only appears when there is still something open to do — an empty
 * account with no tasks does not need a nudge.
 */
@Injectable()
export class ReentryService {
  constructor(private readonly prisma: PrismaService) {}

  async report(userId: string, now: Date = new Date()): Promise<ReentryReport> {
    // Opening Today creates today's daily note, so counting daily notes as
    // activity would reset the counter on every visit and the card could never
    // appear. Only notes the user filed themselves count.
    const dailyFolder = await this.prisma.note_folders.findFirst({
      where: { user_id: userId, name: DAILY_FOLDER_NAME },
      select: { id: true },
    });
    const [lastEvent, lastTask, lastNote, openTasks] = await Promise.all([
      this.prisma.task_execution_events.findFirst({
        where: { user_id: userId },
        orderBy: { occurred_at: 'desc' },
        select: { occurred_at: true },
      }),
      this.prisma.tasks.findFirst({
        where: { user_id: userId, deleted_at: null },
        orderBy: { created_at: 'desc' },
        select: { created_at: true },
      }),
      this.prisma.notes.findFirst({
        where: {
          user_id: userId,
          // folder_id is nullable: `NOT { folder_id: x }` would drop unfiled
          // notes (NULL <> x is NULL), so the unfiled case is spelled out.
          ...(dailyFolder ? { OR: [{ folder_id: null }, { folder_id: { not: dailyFolder.id } }] } : {}),
        },
        orderBy: { created_at: 'desc' },
        select: { created_at: true },
      }),
      this.prisma.tasks.findMany({
        where: {
          user_id: userId,
          deleted_at: null,
          status: { notIn: ['COMPLETED', 'ARCHIVED', 'CANCELED'] },
        },
        // Smallest first: the re-entry offer is the easiest door back in, not
        // the most important task.
        orderBy: [
          { estimated_duration_minutes: { sort: 'asc', nulls: 'last' } },
          { system_ranking: { sort: 'desc', nulls: 'last' } },
          { created_at: 'desc' },
        ],
        take: SUGGESTION_COUNT,
        select: { id: true, title: true, estimated_duration_minutes: true, status: true },
      }),
    ]);

    const stamps = [lastEvent?.occurred_at, lastTask?.created_at, lastNote?.created_at].filter(
      (value): value is Date => value instanceof Date,
    );
    if (!stamps.length) {
      return { needs_reentry: false, days_away: null, last_activity_at: null, suggestions: [] };
    }

    const last = new Date(Math.max(...stamps.map((value) => value.getTime())));
    const daysAway = Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86_400_000));
    const needsReentry = daysAway >= REENTRY_AFTER_DAYS && openTasks.length > 0;

    return {
      needs_reentry: needsReentry,
      days_away: daysAway,
      last_activity_at: last.toISOString(),
      suggestions: needsReentry
        ? openTasks.map((row) => ({
            id: row.id,
            title: row.title,
            estimated_duration_minutes: row.estimated_duration_minutes,
            status: row.status,
          }))
        : [],
    };
  }
}
