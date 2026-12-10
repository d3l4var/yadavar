/**
 * P2.4 — behavioural patterns.
 *
 * The execution history was only ever reduced to a single `h` component, so the
 * product could not answer the one question an ADHD user actually has: *when do
 * I get things done?* This module reports the distribution of completions and
 * starts in the user's own timezone. It counts; it does not interpret, score or
 * recommend. With too little data it says so instead of drawing a chart of noise.
 *
 * Pure: no database, no ambient clock.
 */

export type PatternState = 'learned' | 'not_enough_history';

export interface PatternTask {
  created_at: Date | string;
  completed_at?: Date | string | null;
  /** First STARTED event, if the task was ever started. */
  started_at?: Date | string | null;
}

export interface PatternBucket {
  /** Inclusive start hour of the bucket, in the user's timezone. */
  from: number;
  to: number;
  count: number;
  share: number;
}

export interface WeekdayBucket {
  /** 0 = Sunday … 6 = Saturday, matching the calendar's day keys. */
  index: number;
  day: string;
  count: number;
  share: number;
}

export interface Patterns {
  state: PatternState;
  samples: number;
  minimum_samples: number;
  /** Completions per 3-hour block of the local day. */
  hourly: PatternBucket[];
  /** Completions per local weekday. */
  weekday: WeekdayBucket[];
  /** How long after creating a task the user actually starts it. */
  start_delay_minutes: { median: number | null; samples: number };
}

export const MINIMUM_PATTERN_SAMPLES = 5;
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const BUCKET_HOURS = 3;

const toDate = (value: Date | string | null | undefined): Date | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Local hour and weekday for a moment, in the user's timezone.
 *
 * The formatter is cached per timezone: constructing one per task turned a
 * 500-row report into 500 `Intl` instantiations for no reason.
 */
const FORMATTERS = new Map<string, Intl.DateTimeFormat | null>();

export function localParts(date: Date, timeZone: string): { hour: number; weekday: number } | null {
  if (!FORMATTERS.has(timeZone)) {
    try {
      FORMATTERS.set(
        timeZone,
        new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23', weekday: 'short' }),
      );
    } catch {
      // An invalid timezone must not take the endpoint down; remember the failure
      // so a bad profile does not retry the throw for every row.
      FORMATTERS.set(timeZone, null);
    }
  }
  const formatter = FORMATTERS.get(timeZone);
  if (!formatter) return null;

  try {
    const parts = formatter.formatToParts(date);
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const day = parts.find((part) => part.type === 'weekday')?.value?.toLowerCase().slice(0, 3) ?? '';
    const weekday = DAYS.indexOf(day);
    if (!Number.isFinite(hour) || weekday < 0) return null;
    return { hour, weekday };
  } catch {
    return null;
  }
}

const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

export function buildPatterns(
  tasks: PatternTask[],
  timeZone: string,
  options: { minimum_samples?: number } = {},
): Patterns {
  const minimum = options.minimum_samples ?? MINIMUM_PATTERN_SAMPLES;
  const hourly = Array.from({ length: 24 / BUCKET_HOURS }, (_, index) => ({
    from: index * BUCKET_HOURS,
    to: index * BUCKET_HOURS + BUCKET_HOURS,
    count: 0,
    share: 0,
  }));
  const weekday = DAYS.map((day, index) => ({ index, day, count: 0, share: 0 }));

  let completions = 0;
  const delays: number[] = [];

  for (const task of tasks) {
    const created = toDate(task.created_at);
    const started = toDate(task.started_at ?? null);
    if (created && started && started.getTime() >= created.getTime()) {
      delays.push(Math.round((started.getTime() - created.getTime()) / 60_000));
    }

    const completed = toDate(task.completed_at ?? null);
    if (!completed) continue;
    const parts = localParts(completed, timeZone);
    if (!parts) continue;
    hourly[Math.floor(parts.hour / BUCKET_HOURS)].count += 1;
    weekday[parts.weekday].count += 1;
    completions += 1;
  }

  if (completions) {
    for (const bucket of hourly) bucket.share = Number((bucket.count / completions).toFixed(3));
    for (const bucket of weekday) bucket.share = Number((bucket.count / completions).toFixed(3));
  }

  return {
    state: completions >= minimum ? 'learned' : 'not_enough_history',
    samples: completions,
    minimum_samples: minimum,
    hourly,
    weekday,
    start_delay_minutes: { median: median(delays), samples: delays.length },
  };
}
