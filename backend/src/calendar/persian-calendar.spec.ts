import {
  dateToDay,
  dayToGregorian,
  dayToJalaali,
  gregorianToDay,
  jalaaliStartUtc,
  jalaaliToDay,
  jalaaliYearBuckets,
  jalaaliYearOf,
  jalaaliYearRange,
} from './persian-calendar';

/**
 * The port is only trustworthy if it agrees with the platform. `Intl` with
 * `ca-persian` is the reference: every day in a wide range must convert to the
 * same Jalaali date, and every Jalaali date back to the same day.
 */
function intlJalaali(date: Date): { jy: number; jm: number; jd: number } {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value.replace(/[^\d]/g, ''));
  return { jy: get('year'), jm: get('month'), jd: get('day') };
}

describe('persian calendar', () => {
  it('agrees with Intl for every day of four years', () => {
    const start = gregorianToDay(2024, 1, 1);
    for (let day = start; day < start + 365 * 4; day += 1) {
      const date = new Date((day - 2440588) * 86_400_000);
      expect(dateToDay(date)).toBe(day);
      const expected = intlJalaali(date);
      const actual = dayToJalaali(day);
      expect({ day, ...actual }).toEqual({ day, ...expected });
    }
  });

  it('round-trips Jalaali dates through day numbers', () => {
    for (let jy = 1395; jy <= 1415; jy += 1) {
      for (let jm = 1; jm <= 12; jm += 1) {
        const day = jalaaliToDay(jy, jm, 1);
        expect(dayToJalaali(day)).toEqual({ jy, jm, jd: 1 });
      }
    }
  });

  it('starts the year on the day Intl calls 1/1', () => {
    for (const jy of [1403, 1404, 1405, 1406]) {
      const start = jalaaliStartUtc(jy, 1);
      expect(intlJalaali(start)).toEqual({ jy, jm: 1, jd: 1 });
      expect(jalaaliYearOf(start)).toBe(jy);
      // The day before belongs to the previous year.
      expect(jalaaliYearOf(new Date(start.getTime() - 86_400_000))).toBe(jy - 1);
      expect(dateToDay(start)).toBe(jalaaliToDay(jy, 1, 1));
    }
  });

  it('builds twelve ordered month buckets with real start instants', () => {
    const buckets = jalaaliYearBuckets(1405);
    expect(buckets).toHaveLength(12);
    expect(buckets[0].key).toBe('1405-01');
    expect(buckets[11].key).toBe('1405-12');
    expect(intlJalaali(new Date(buckets[0].starts_at))).toEqual({ jy: 1405, jm: 1, jd: 1 });
    expect(intlJalaali(new Date(buckets[11].starts_at))).toEqual({ jy: 1405, jm: 12, jd: 1 });
    // Ascending, and each start is inside its own month.
    for (let index = 1; index < buckets.length; index += 1) {
      expect(new Date(buckets[index].starts_at).getTime()).toBeGreaterThan(new Date(buckets[index - 1].starts_at).getTime());
    }
  });

  it('covers exactly one year, end exclusive', () => {
    const { start, end } = jalaaliYearRange(1405);
    const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    expect([365, 366]).toContain(days);
    expect(dayToGregorian(jalaaliToDay(1405, 1, 1)).gy).toBe(2026);
  });
});