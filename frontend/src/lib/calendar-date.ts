/**
 * Calendar-entry all-day dates are date-only values in the calendar's IANA
 * timezone. Storage remains a half-open instant interval [start, end).
 *
 * Do not use Date("YYYY-MM-DD") or add 24 hours here: the former is parsed as
 * UTC and the latter breaks on 23/25-hour DST days.
 */
type DateParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function formatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function partsAt(instant: Date, timeZone: string): DateParts {
  const values = formatter(timeZone).formatToParts(instant);
  const read = (type: string) => Number(values.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute'), second: read('second') };
}

function parseDate(value: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError('Expected a YYYY-MM-DD calendar date');
  const [, y, m, d] = match;
  const year = Number(y), month = Number(m), day = Number(d);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
    throw new RangeError('Invalid calendar date');
  }
  return { year, month, day };
}

function tuple(parts: DateParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

function compareWallTime(a: DateParts, b: DateParts): number {
  return tuple(a) - tuple(b);
}

/** Convert a calendar wall-clock value to an instant in an IANA timezone. */
export function calendarDateTimeToUtc(value: string, timeZone: string): Date {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new RangeError('Expected a YYYY-MM-DDTHH:mm calendar date-time');
  const date = parseDate(match[1]);
  const hour = Number(match[2]), minute = Number(match[3]);
  if (hour > 23 || minute > 59) throw new RangeError('Invalid calendar time');
  const target: DateParts = { ...date, hour, minute, second: 0 };
  const wallEpoch = tuple(target);
  let candidate = wallEpoch;

  // Offset iteration resolves ordinary wall times. If the requested wall time
  // is ambiguous, the converged offset is retained; gaps use the fallback below.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const actual = partsAt(new Date(candidate), timeZone);
    const next = candidate + (wallEpoch - tuple(actual));
    if (next === candidate) return new Date(candidate);
    candidate = next;
  }

  const exact = partsAt(new Date(candidate), timeZone);
  if (compareWallTime(exact, target) === 0) return new Date(candidate);

  // A few zones advance clocks at midnight. If 00:00 does not exist, choose
  // the first valid instant on that local date (compatible disambiguation).
  // Search a full timezone-offset envelope so UTC+14 and UTC-12 are covered.
  const from = candidate - 18 * 60 * 60 * 1000;
  for (let offset = 0; offset <= 36 * 60; offset += 1) {
    const probe = new Date(from + offset * 60_000);
    const local = partsAt(probe, timeZone);
    if (compareWallTime(local, target) >= 0 && (local.year !== date.year || local.month !== date.month || local.day !== date.day)) {
      break;
    }
    if (compareWallTime(local, target) >= 0) return probe;
  }
  throw new RangeError('Could not resolve calendar date in timezone');
}

/** The local YYYY-MM-DD represented by an instant in a calendar timezone. */
export function dateInCalendarZone(instant: Date, timeZone: string): string {
  const parts = partsAt(instant, timeZone);
  return [String(parts.year).padStart(4, '0'), String(parts.month).padStart(2, '0'), String(parts.day).padStart(2, '0')].join('-');
}

export function addCalendarDays(value: string, amount: number): string {
  const { year, month, day } = parseDate(value);
  const next = new Date(Date.UTC(year, month - 1, day + amount));
  return [String(next.getUTCFullYear()).padStart(4, '0'), String(next.getUTCMonth() + 1).padStart(2, '0'), String(next.getUTCDate()).padStart(2, '0')].join('-');
}

/** Inclusive UI dates -> exclusive UTC storage boundaries. */
export function allDayDatesToUtc(startDate: string, inclusiveEndDate: string, timeZone: string): { start_at: string; end_at: string } {
  parseDate(startDate);
  parseDate(inclusiveEndDate);
  if (inclusiveEndDate < startDate) throw new RangeError('Goal end date must not precede its start date');
  return {
    start_at: calendarDateTimeToUtc(`${startDate}T00:00`, timeZone).toISOString(),
    end_at: calendarDateTimeToUtc(`${addCalendarDays(inclusiveEndDate, 1)}T00:00`, timeZone).toISOString(),
  };
}

/** Half-open UTC storage interval -> inclusive UI dates. */
export function allDayUtcToDates(startAt: string, endAt: string, timeZone: string): { startDate: string; endDate: string } {
  const start = new Date(startAt);
  const end = new Date(endAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
    throw new RangeError('Invalid stored goal interval');
  }
  return {
    startDate: dateInCalendarZone(start, timeZone),
    endDate: end.getTime() === start.getTime()
      ? dateInCalendarZone(start, timeZone)
      : dateInCalendarZone(new Date(end.getTime() - 1), timeZone),
  };
}
