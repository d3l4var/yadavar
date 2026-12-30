import { dateToDay, dayToJalaali, dayToGregorian, gregorianToDay, jalaaliToDay } from './persian-calendar';

export type AggregateView = 'month' | 'season' | 'year';
export type Hemisphere = 'north' | 'south';
export type DateParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatterCache.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatterCache.set(timeZone, value);
  }
  return value;
}

export function isValidTimeZone(value: string | null | undefined): value is string {
  if (!value) return false;
  try { formatter(value).format(new Date(0)); return true; } catch { return false; }
}

export function partsAt(instant: Date, timeZone: string): DateParts {
  const values = formatter(timeZone).formatToParts(instant);
  const read = (type: string) => Number(values.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute'), second: read('second') };
}

export function dateKeyAt(instant: Date, timeZone: string): string {
  const p = partsAt(instant, timeZone);
  return dateKey(p.year, p.month, p.day);
}

export function dateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDateKey(value: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError('Expected a YYYY-MM-DD calendar date');
  const [, ys, ms, ds] = match;
  const year = Number(ys), month = Number(ms), day = Number(ds);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
    throw new RangeError('Invalid calendar date');
  }
  return { year, month, day };
}

export function addDateDays(value: string, amount: number): string {
  const { year, month, day } = parseDateKey(value);
  const next = new Date(Date.UTC(year, month - 1, day + amount));
  return dateKey(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/** Resolve the first instant belonging to a local date, including zones that skip midnight. */
export function zonedStartOfDay(value: string, timeZone: string): Date {
  const target = parseDateKey(value);
  const wall = Date.UTC(target.year, target.month - 1, target.day);
  let candidate = wall;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const actual = partsAt(new Date(candidate), timeZone);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const next = candidate + (wall - represented);
    if (next === candidate && actual.year === target.year && actual.month === target.month && actual.day === target.day) {
      return new Date(candidate);
    }
    candidate = next;
  }

  // A forward offset transition can make 00:00 nonexistent (for example
  // America/Sao_Paulo on 2018-11-04). Find the first instant whose local
  // date is the requested date instead of treating that valid date as invalid.
  let low = wall - 36 * 60 * 60 * 1000;
  let high = wall + 36 * 60 * 60 * 1000;
  const key = value;
  if (dateKeyAt(new Date(low), timeZone) >= key || dateKeyAt(new Date(high), timeZone) < key) {
    throw new RangeError(`Could not resolve local date ${value} in ${timeZone}`);
  }
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (dateKeyAt(new Date(mid), timeZone) >= key) high = mid;
    else low = mid;
  }
  const first = new Date(high);
  if (dateKeyAt(first, timeZone) !== key) {
    throw new RangeError(`Local date ${value} does not exist in ${timeZone}`);
  }
  return first;
}

function monthKey(value: string): string { return value.slice(0, 7); }

function seasonForMonth(month: number, hemisphere: Hemisphere): 'spring' | 'summer' | 'autumn' | 'winter' {
  const north = (['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'] as const)[month - 1];
  if (hemisphere === 'north') return north;
  return ({ spring: 'autumn', autumn: 'spring', summer: 'winter', winter: 'summer' } as const)[north];
}

const START_MONTH: Record<Hemisphere, Record<'spring' | 'summer' | 'autumn' | 'winter', number>> = {
  north: { spring: 3, summer: 6, autumn: 9, winter: 12 },
  south: { spring: 9, summer: 12, autumn: 3, winter: 6 },
};

export interface AggregatePeriod {
  view: AggregateView;
  label: string;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  hemisphere: Hemisphere;
  start: Date;
  end: Date; // exclusive
  startDate: string;
  endDateExclusive: string;
  persianYear: number | null;
  buckets: Array<{ key: string; starts_at?: string }>;
  bucketKeyForDate: (key: string) => string;
}

/** One canonical period resolver shared by summary and goals. Anchor accepts date-only or an ISO instant. */
export function resolveAggregatePeriod(
  view: AggregateView,
  anchorInput: string | undefined,
  timeZone: string,
  hemisphere: Hemisphere = 'north',
  persianCalendar = false,
): AggregatePeriod {
  let anchorDate: string;
  if (anchorInput && /^\d{4}-\d{2}-\d{2}$/.test(anchorInput)) {
    parseDateKey(anchorInput);
    anchorDate = anchorInput;
  } else {
    const instant = anchorInput ? new Date(anchorInput) : new Date();
    if (Number.isNaN(instant.getTime())) throw new RangeError('anchor must be an ISO date or instant');
    anchorDate = dateKeyAt(instant, timeZone);
  }
  const anchorParts = parseDateKey(anchorDate);
  const anchorDay = new Date(Date.UTC(anchorParts.year, anchorParts.month - 1, anchorParts.day));
  const season = seasonForMonth(anchorParts.month, hemisphere);

  let startDate: string;
  let endDateExclusive: string;
  let label: string;
  let persianYear: number | null = null;
  let buckets: Array<{ key: string; starts_at?: string }>;

  if (view === 'year' && persianCalendar) {
    persianYear = dayToJalaali(dateToDay(anchorDay)).jy;
    const startGregorian = dayToGregorian(jalaaliToDay(persianYear, 1, 1));
    const endGregorian = dayToGregorian(jalaaliToDay(persianYear + 1, 1, 1));
    startDate = dateKey(startGregorian.gy, startGregorian.gm, startGregorian.gd);
    endDateExclusive = dateKey(endGregorian.gy, endGregorian.gm, endGregorian.gd);
    label = String(persianYear);
    buckets = Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;
      const key = `${persianYear}-${String(month).padStart(2, '0')}`;
      const day = dayToGregorian(jalaaliToDay(persianYear!, month, 1));
      return { key, starts_at: zonedStartOfDay(dateKey(day.gy, day.gm, day.gd), timeZone).toISOString() };
    });
  } else {
    persianYear = null;
    if (view === 'year') {
      startDate = dateKey(anchorParts.year, 1, 1);
      endDateExclusive = dateKey(anchorParts.year + 1, 1, 1);
      label = String(anchorParts.year);
    } else if (view === 'month') {
      startDate = dateKey(anchorParts.year, anchorParts.month, 1);
      const next = new Date(Date.UTC(anchorParts.year, anchorParts.month, 1));
      endDateExclusive = dateKey(next.getUTCFullYear(), next.getUTCMonth() + 1, 1);
      label = `${anchorParts.year}-${String(anchorParts.month).padStart(2, '0')}`;
    } else {
      const startMonth = START_MONTH[hemisphere][season];
      const startYear = startMonth > anchorParts.month ? anchorParts.year - 1 : anchorParts.year;
      startDate = dateKey(startYear, startMonth, 1);
      const next = new Date(Date.UTC(startYear, startMonth + 2, 1));
      endDateExclusive = dateKey(next.getUTCFullYear(), next.getUTCMonth() + 1, 1);
      label = `${season}-${startYear}`;
    }
    const count = view === 'year' ? 12 : view === 'season' ? 3 : 0;
    buckets = count
      ? Array.from({ length: count }, (_, index) => {
          const start = parseDateKey(startDate);
          const monthDate = new Date(Date.UTC(start.year, start.month - 1 + index, 1));
          const key = `${monthDate.getUTCFullYear()}-${String(monthDate.getUTCMonth() + 1).padStart(2, '0')}`;
          return { key };
        })
      : [];
  }

  const bucketKeyForDate = (key: string) => {
    if (view === 'month') return key;
    if (persianYear !== null) {
      const p = parseDateKey(key);
      const j = dayToJalaali(gregorianToDay(p.year, p.month, p.day));
      return `${j.jy}-${String(j.jm).padStart(2, '0')}`;
    }
    return monthKey(key);
  };

  return {
    view, label, season, hemisphere,
    start: zonedStartOfDay(startDate, timeZone),
    end: zonedStartOfDay(endDateExclusive, timeZone),
    startDate, endDateExclusive, persianYear, buckets, bucketKeyForDate,
  };
}
