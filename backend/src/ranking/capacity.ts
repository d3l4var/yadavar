import type { Level } from './score';

/**
 * P2.1 — capacity. Pure functions: the caller supplies `now`, the user's
 * timezone and the busy intervals, so the result can be reproduced from a
 * snapshot.
 *
 * Time and energy are deliberately separate: `C` in the score uses time, `E`
 * uses energy. Neither is derived from the other.
 */

export interface TimeWindow {
  start: string; // "09:00"
  end: string; // "13:00"
}

export interface WorkingHoursRule {
  timezone?: string;
  days?: Record<string, TimeWindow[]>;
  daily_max_minutes?: number;
  break_minutes?: number;
}

export type CapacitySource = 'WORKING_HOURS' | 'DEFAULT_ASSUMPTION' | 'UNKNOWN';

export interface TimeCapacity {
  time_minutes: number;
  source: CapacitySource;
  confidence: number;
  detail: {
    planned_minutes: number;
    elapsed_minutes: number;
    busy_minutes: number;
    break_minutes: number;
    windows: TimeWindow[];
  };
}

export const DEFAULT_CAPACITY_MINUTES = 480;
export const DEFAULT_CAPACITY_CONFIDENCE = 0.3;
export const MEASURED_CAPACITY_CONFIDENCE = 0.9;

/** Budget of *focused work*, not waking hours and not free time. */
export const ENERGY_BUDGET_MINUTES: Record<Level, number> = { LOW: 120, MEDIUM: 240, HIGH: 360 };

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function minutesOf(value: string): number | null {
  const match = HHMM.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Accepts the free-form `planning_rules.rule_value` JSON. */
export function parseWorkingHours(ruleValue: unknown): WorkingHoursRule | null {
  if (!ruleValue || typeof ruleValue !== 'object') return null;
  const raw = ruleValue as Record<string, unknown>;
  const days = raw.days && typeof raw.days === 'object' ? (raw.days as Record<string, TimeWindow[]>) : undefined;
  const cleaned: Record<string, TimeWindow[]> = {};
  let sawWindow = false;

  for (const [day, windows] of Object.entries(days ?? {})) {
    const key = day.toLowerCase().slice(0, 3);
    if (!DAY_KEYS.includes(key as (typeof DAY_KEYS)[number]) || !Array.isArray(windows)) continue;
    const valid: TimeWindow[] = [];
    for (const window of windows) {
      const start = minutesOf(String(window?.start ?? ''));
      const end = minutesOf(String(window?.end ?? ''));
      if (start === null || end === null || end <= start) continue;
      valid.push({ start: window.start, end: window.end });
      sawWindow = true;
    }
    if (valid.length) cleaned[key] = valid;
  }

  if (!sawWindow) return null;
  return {
    timezone: typeof raw.timezone === 'string' ? raw.timezone : undefined,
    days: cleaned,
    daily_max_minutes: typeof raw.daily_max_minutes === 'number' ? raw.daily_max_minutes : undefined,
    break_minutes: typeof raw.break_minutes === 'number' ? raw.break_minutes : 0,
  };
}

export interface LocalParts {
  dateKey: string; // YYYY-MM-DD in the user's timezone
  dayKey: (typeof DAY_KEYS)[number];
  minutesOfDay: number;
  /** ms to add to a UTC timestamp to obtain the wall clock of that zone. */
  offsetMs: number;
  /** Seconds + milliseconds of the instant this was derived from. */
  subMinuteMs: number;
}

export function safeTimezone(timezone: string | null | undefined): string {
  if (!timezone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone }).format(0);
    return timezone;
  } catch {
    // A bad value (typo, stale client, manual edit) must never take the whole
    // endpoint down — fall back to UTC and let the caller report it.
    return 'UTC';
  }
}

export function localParts(now: Date, timezone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTimezone(timezone),
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(now)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }

  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const dayKey = (parts.weekday ?? 'Sun').toLowerCase().slice(0, 3) as LocalParts['dayKey'];

  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    dayKey,
    minutesOfDay: hour * 60 + minute,
    offsetMs: wallAsUtc - now.getTime(),
    // The wall clock above is truncated to the minute, so the current instant
    // carries a sub-minute remainder that must not leak into every boundary
    // derived from it (see `wallClockToUtc`).
    subMinuteMs: now.getTime() % 60_000,
  };
}

/** Absolute UTC ms for a wall-clock time on the user's current local day. */
export function wallClockToUtc(parts: LocalParts, minutes: number): number {
  const [year, month, day] = parts.dateKey.split('-').map(Number);
  // Without dropping the sub-minute remainder, a working window, a protected
  // stretch or a rest boundary landed up to 59.999s late — enough for a free
  // window to overlap protected time by a fraction of a second.
  return Date.UTC(year, month - 1, day, 0, 0) + minutes * 60_000 - parts.offsetMs - parts.subMinuteMs;
}

const overlap = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));

/**
 * Remaining time today: planned windows minus what has already elapsed, minus
 * fixed commitments that fall inside those windows, minus breaks.
 *
 * With no `WORKING_HOURS` rule the result is a labelled assumption (8h, low
 * confidence) — never a silent number, and never the old hard-coded 16h.
 */
export function timeCapacity(input: {
  rule: WorkingHoursRule | null;
  now: Date;
  timezone: string;
  busy: Array<{ start: Date | string; end: Date | string }>;
}): TimeCapacity {
  const { rule, now, timezone, busy } = input;
  const parts = localParts(now, timezone);
  const windows = rule?.days?.[parts.dayKey] ?? [];

  if (!windows.length) {
    return {
      time_minutes: DEFAULT_CAPACITY_MINUTES,
      source: 'DEFAULT_ASSUMPTION',
      confidence: DEFAULT_CAPACITY_CONFIDENCE,
      detail: { planned_minutes: DEFAULT_CAPACITY_MINUTES, elapsed_minutes: 0, busy_minutes: 0, break_minutes: 0, windows: [] },
    };
  }

  const spans = windows
    .map((window) => ({
      start: wallClockToUtc(parts, minutesOf(window.start)!),
      end: wallClockToUtc(parts, minutesOf(window.end)!),
    }))
    .sort((a, b) => a.start - b.start);

  const planned = spans.reduce((total, span) => total + (span.end - span.start), 0) / 60_000;
  const capped = rule?.daily_max_minutes ? Math.min(planned, rule.daily_max_minutes) : planned;

  const nowMs = now.getTime();
  const elapsed =
    spans.reduce((total, span) => total + overlap(span.start, span.end, span.start, Math.min(nowMs, span.end)), 0) / 60_000;

  const busyMinutes =
    busy.reduce((total, block) => {
      const start = new Date(block.start).getTime();
      const end = new Date(block.end).getTime();
      if (Number.isNaN(start) || Number.isNaN(end)) return total;
      return total + spans.reduce((sum, span) => sum + overlap(span.start, span.end, start, end), 0) / 60_000;
    }, 0);

  const breaks = rule?.break_minutes ?? 0;
  const remaining = Math.max(0, Math.min(capped, capped - elapsed - busyMinutes - breaks));

  return {
    time_minutes: Math.round(remaining),
    source: 'WORKING_HOURS',
    confidence: MEASURED_CAPACITY_CONFIDENCE,
    detail: {
      planned_minutes: Math.round(planned),
      elapsed_minutes: Math.round(elapsed),
      busy_minutes: Math.round(busyMinutes),
      break_minutes: breaks,
      windows,
    },
  };
}

/** Energy budget from today's check-in — unknown stays unknown, never MEDIUM. */
export function energyCapacity(energy: Level | null | undefined): {
  minutes: number | null;
  source: 'CHECKIN' | 'UNKNOWN';
} {
  if (!energy) return { minutes: null, source: 'UNKNOWN' };
  return { minutes: ENERGY_BUDGET_MINUTES[energy], source: 'CHECKIN' };
}
