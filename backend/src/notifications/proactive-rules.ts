/**
 * A3.1 — Proactive suggestion rules (pure).
 *
 * A3 is "a suggestion the user did not ask for". Three guarantees live here so
 * the service cannot drift from them:
 *
 *   * **Quiet hours** — nothing arrives while the user is asleep (22:00–08:00
 *     in their own timezone).
 *   * **A daily cap** — at most three proactive notifications per rolling 24h.
 *     For an ADHD audience, a noisy assistant is worse than a silent one.
 *   * **Dedupe** — one suggestion per (entity, rule) per 24h; a task that is
 *     still overdue tomorrow gets one new nudge, not one every five minutes.
 *
 * No database, no clock, no NestJS — `now` is always a parameter.
 */
import { safeTimezone } from '../ranking/capacity';

export const PROACTIVE_DAILY_CAP = 3;
export const PROACTIVE_DEDUPE_HOURS = 24;
export const QUIET_START_HOUR = 22;
export const QUIET_END_HOUR = 8;
export const STALLED_AFTER_MINUTES = 90;

export type ProactiveRule = 'OVERDUE_TASK' | 'STALLED_TASK';

export interface ProactiveTask {
  id: string;
  title: string;
  status: string;
  due_date: Date | null;
  updated_at: Date;
}

export interface ProactiveCandidate {
  rule: ProactiveRule;
  task: ProactiveTask;
}

const CLOSED_STATUSES = new Set(['COMPLETED', 'CANCELED', 'ARCHIVED']);

/** 22:00–08:00 local time is quiet. */
export function isQuietHour(hour: number): boolean {
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/**
 * The user's local hour for `now`, or the UTC hour when the timezone is
 * unusable — `Intl` throws on garbage, and a bad timezone must not silence
 * every other user's sweep.
 */
export function localHour(timezone: string | null | undefined, now: Date): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTimezone(timezone),
      hour: '2-digit',
      hour12: false,
    }).format(now);
    const hour = Number.parseInt(formatted, 10);
    return Number.isFinite(hour) ? hour % 24 : now.getUTCHours();
  } catch {
    return now.getUTCHours();
  }
}

export function isOverdue(task: ProactiveTask, now: Date): boolean {
  return (
    task.due_date instanceof Date &&
    task.due_date.getTime() < now.getTime() &&
    !CLOSED_STATUSES.has(task.status)
  );
}

export function isStalled(task: ProactiveTask, now: Date): boolean {
  if (task.status !== 'IN_PROGRESS') return false;
  return now.getTime() - task.updated_at.getTime() >= STALLED_AFTER_MINUTES * 60_000;
}

/**
 * Pick at most one candidate: the oldest overdue task first, then the task
 * that has been in progress the longest. One nudge per sweep keeps the cap
 * meaningful and the bell calm.
 */
export function rankCandidates(tasks: ProactiveTask[], now: Date): ProactiveCandidate[] {
  const overdue = tasks
    .filter((task) => isOverdue(task, now))
    .sort((a, b) => (a.due_date as Date).getTime() - (b.due_date as Date).getTime())
    .map((task) => ({ rule: 'OVERDUE_TASK' as const, task }));

  const stalled = tasks
    .filter((task) => isStalled(task, now))
    .sort((a, b) => a.updated_at.getTime() - b.updated_at.getTime())
    .map((task) => ({ rule: 'STALLED_TASK' as const, task }));

  return [...overdue, ...stalled];
}

export function pickCandidate(tasks: ProactiveTask[], now: Date): ProactiveCandidate | null {
  return rankCandidates(tasks, now)[0] ?? null;
}

export type ProactiveDenyReason = 'QUIET_HOURS' | 'DAILY_CAP' | 'DUPLICATE';
export type ProactiveDecision = { allowed: true } | { allowed: false; reason: ProactiveDenyReason };

export function canEmit(input: {
  now: Date;
  timezone: string | null | undefined;
  emittedLast24h: number;
  alreadyNotifiedForEntity: boolean;
}): ProactiveDecision {
  if (isQuietHour(localHour(input.timezone, input.now))) return { allowed: false, reason: 'QUIET_HOURS' };
  if (input.emittedLast24h >= PROACTIVE_DAILY_CAP) return { allowed: false, reason: 'DAILY_CAP' };
  if (input.alreadyNotifiedForEntity) return { allowed: false, reason: 'DUPLICATE' };
  return { allowed: true };
}

/** The notification title/body for a candidate. Persian, short, no blame. */
export function buildProactiveNotification(
  rule: ProactiveRule,
  task: ProactiveTask,
  persian = true,
): { title: string; body: string } {
  if (persian) {
    if (rule === 'OVERDUE_TASK') {
      return {
        title: `کار «${task.title}» از سررسید گذشته`,
        body: 'این کار هنوز باز است. می‌خواهی امروز برایش وقت بگذاری؟',
      };
    }
    return {
      title: `کار «${task.title}» نیمه‌کاره مانده`,
      body: 'بیش از ۹۰ دقیقه است که این کار در حال انجام است. یک قدم کوچک یا یک استراحت؟',
    };
  }
  if (rule === 'OVERDUE_TASK') {
    return {
      title: `Task "${task.title}" is past its due date`,
      body: 'It is still open. Want to give it time today?',
    };
  }
  return {
    title: `Task "${task.title}" has been in progress for a while`,
    body: 'It has been in progress for over 90 minutes. One small step, or a break?',
  };
}
