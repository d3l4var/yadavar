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
/** A-012 — this many ignored suggestions in the window is a pattern, not noise. */
export const ADAPTIVE_SILENCE_AFTER_IGNORED = 3;
export const ADAPTIVE_SILENCE_WINDOW_HOURS = 7 * 24;
/** A-012 — how long the assistant stays quiet before trying once more. */
export const ADAPTIVE_SILENCE_HOURS = 72;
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
  /** A3.3 — needed to decide whether a stalled task is worth splitting. */
  estimated_duration_minutes?: number | null;
  /** A3.3 — live (not soft-deleted) sub-tasks already under this task. */
  subtask_count?: number;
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

/** A3.3 — a stalled task is only worth splitting when it is a real chunk. */
export const SPLIT_MIN_ESTIMATE_MINUTES = 30;

/**
 * A3.3 — the SPLIT eligibility (spec D2), four conditions that must all hold:
 * the task is stalled (IN_PROGRESS for over 90 minutes), it has no live
 * sub-tasks yet, it has an estimate, and that estimate is at least 30 minutes.
 * Anything else keeps the READY template — SPLIT is the conservative branch.
 */
export function isSplittable(task: ProactiveTask, now: Date): boolean {
  if (!isStalled(task, now)) return false;
  if ((task.subtask_count ?? 0) > 0) return false;
  const estimate = task.estimated_duration_minutes;
  return typeof estimate === 'number' && estimate >= SPLIT_MIN_ESTIMATE_MINUTES;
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

export type ProactiveDenyReason = 'QUIET_HOURS' | 'DAILY_CAP' | 'DUPLICATE' | 'ADAPTIVE_SILENCE';
export type ProactiveDecision = { allowed: true } | { allowed: false; reason: ProactiveDenyReason };

/**
 * A-012 — Adaptive Silence.
 *
 * Three suggestions in the last week and not a single one read is a pattern:
 * the assistant has become part of the noise it was meant to remove. It goes
 * quiet for 72 hours (measured from the last suggestion) and then tries once
 * more. Reading any suggestion lifts the silence immediately — the user is
 * listening again.
 */
export function isAdaptiveSilence(input: {
  recentEmitted: number;
  recentRead: number;
  lastEmittedAt: Date | null;
  now: Date;
}): boolean {
  if (input.recentEmitted < ADAPTIVE_SILENCE_AFTER_IGNORED) return false;
  if (input.recentRead > 0) return false;
  if (!input.lastEmittedAt) return false;
  return input.now.getTime() - input.lastEmittedAt.getTime() < ADAPTIVE_SILENCE_HOURS * 3600 * 1000;
}

export function canEmit(input: {
  now: Date;
  timezone: string | null | undefined;
  emittedLast24h: number;
  alreadyNotifiedForEntity: boolean;
  /** A-012 — true when the user has been ignoring suggestions (see isAdaptiveSilence). */
  adaptiveSilence?: boolean;
}): ProactiveDecision {
  if (isQuietHour(localHour(input.timezone, input.now))) return { allowed: false, reason: 'QUIET_HOURS' };
  if (input.adaptiveSilence) return { allowed: false, reason: 'ADAPTIVE_SILENCE' };
  if (input.emittedLast24h >= PROACTIVE_DAILY_CAP) return { allowed: false, reason: 'DAILY_CAP' };
  if (input.alreadyNotifiedForEntity) return { allowed: false, reason: 'DUPLICATE' };
  return { allowed: true };
}

/** The notification title/body for a candidate. Persian, short, no blame. */
export function buildProactiveNotification(
  rule: ProactiveRule,
  task: ProactiveTask,
  persian = true,
  splitSteps?: number | null,
): { title: string; body: string } {
  // A3.3 — the split variant of STALLED says how many steps the plan carries;
  // the user approves a number they can see, not a vague "break it down".
  if (rule === 'STALLED_TASK' && splitSteps && splitSteps > 0) {
    if (persian) {
      return {
        title: `کار «${task.title}» نیمه‌کاره مانده — تقسیم به ${splitSteps} گام کوچک`,
        body: 'بیش از ۹۰ دقیقه است که این کار در حال انجام است. با یک کلیک به گام‌های کوچک تقسیمش کن.',
      };
    }
    return {
      title: `Task "${task.title}" has been in progress for a while — split into ${splitSteps} small steps`,
      body: 'It has been in progress for over 90 minutes. Split it into small steps with one click.',
    };
  }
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
