import {
  addDateDays,
  dateKeyAt,
  isValidTimeZone,
  resolveAggregatePeriod,
  zonedStartOfDay,
} from './calendar-timezone';

describe('calendar timezone aggregate periods', () => {
  it('resolves Berlin month boundaries at local midnight, including the spring DST offset change', () => {
    const period = resolveAggregatePeriod('month', '2026-03-15', 'Europe/Berlin');
    expect(period.start.toISOString()).toBe('2026-02-28T23:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-03-31T22:00:00.000Z');
    expect(period.startDate).toBe('2026-03-01');
    expect(period.endDateExclusive).toBe('2026-04-01');
  });

  it('resolves a Los Angeles month in its own timezone rather than UTC', () => {
    const period = resolveAggregatePeriod('month', '2026-01-15', 'America/Los_Angeles');
    expect(period.start.toISOString()).toBe('2026-01-01T08:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-02-01T08:00:00.000Z');
  });

  it('resolves Tehran midnight and date keys without shifting the calendar date', () => {
    const start = zonedStartOfDay('2026-03-21', 'Asia/Tehran');
    expect(start.toISOString()).toBe('2026-03-20T20:30:00.000Z');
    expect(dateKeyAt(start, 'Asia/Tehran')).toBe('2026-03-21');
    expect(dateKeyAt(new Date('2026-03-20T20:29:59.999Z'), 'Asia/Tehran')).toBe('2026-03-20');
  });

  it('resolves the first valid local instant when a timezone skips midnight', () => {
    const start = zonedStartOfDay('2018-11-04', 'America/Sao_Paulo');
    expect(start.toISOString()).toBe('2018-11-04T03:00:00.000Z');
    expect(dateKeyAt(start, 'America/Sao_Paulo')).toBe('2018-11-04');
  });

  it('uses 23-hour and 25-hour local days across Berlin DST transitions', () => {
    const spring = zonedStartOfDay('2026-03-29', 'Europe/Berlin').getTime();
    const springNext = zonedStartOfDay(addDateDays('2026-03-29', 1), 'Europe/Berlin').getTime();
    const autumn = zonedStartOfDay('2026-10-25', 'Europe/Berlin').getTime();
    const autumnNext = zonedStartOfDay(addDateDays('2026-10-25', 1), 'Europe/Berlin').getTime();
    expect(springNext - spring).toBe(23 * 60 * 60 * 1000);
    expect(autumnNext - autumn).toBe(25 * 60 * 60 * 1000);
  });

  it('keeps Persian year buckets in chronological order with timezone-aware starts', () => {
    const period = resolveAggregatePeriod('year', '2026-03-21', 'Asia/Tehran', 'north', true);
    expect(period.label).toBe('1405');
    expect(period.buckets).toHaveLength(12);
    expect(period.buckets[0].starts_at).toBe('2026-03-20T20:30:00.000Z');
    expect(period.start.toISOString()).toBe(period.buckets[0].starts_at);
    expect(period.end.getTime()).toBeGreaterThan(period.start.getTime());
  });

  it('uses the previous year for a season that crosses the Gregorian year boundary', () => {
    const period = resolveAggregatePeriod('season', '2026-01-15', 'Europe/Berlin');
    expect(period.label).toBe('winter-2025');
    expect(period.startDate).toBe('2025-12-01');
    expect(period.endDateExclusive).toBe('2026-03-01');
  });

  it('validates IANA timezone identifiers and rejects malformed values', () => {
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Not/A_Zone')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });
});
