import {
  DEFAULT_CAPACITY_MINUTES,
  safeTimezone,
  ENERGY_BUDGET_MINUTES,
  energyCapacity,
  localParts,
  minutesOf,
  parseWorkingHours,
  timeCapacity,
  wallClockToUtc,
} from './capacity';

/** Deterministic tests for capacity — fixed clock, fixed timezone, no database. */

const TZ = 'Asia/Tehran'; // UTC+03:30, no DST — keeps the arithmetic checkable
const at = (iso: string) => new Date(iso);

const rule = parseWorkingHours({
  timezone: TZ,
  days: {
    mon: [{ start: '09:00', end: '13:00' }, { start: '15:00', end: '18:00' }],
    tue: [{ start: '09:00', end: '17:00' }],
  },
  daily_max_minutes: 480,
  break_minutes: 15,
});

describe('parseWorkingHours', () => {
  it('accepts a well-formed rule', () => {
    expect(rule).not.toBeNull();
    expect(rule?.days?.mon).toHaveLength(2);
    expect(rule?.break_minutes).toBe(15);
  });

  it('rejects garbage instead of trusting it', () => {
    expect(parseWorkingHours(null)).toBeNull();
    expect(parseWorkingHours({})).toBeNull();
    expect(parseWorkingHours({ days: { mon: [{ start: '9am', end: '17:00' }] } })).toBeNull();
    expect(parseWorkingHours({ days: { mon: [{ start: '18:00', end: '09:00' }] } })).toBeNull();
  });

  it('ignores unknown weekdays but keeps the valid ones', () => {
    const parsed = parseWorkingHours({ days: { funday: [{ start: '09:00', end: '10:00' }], mon: [{ start: '09:00', end: '10:00' }] } });
    expect(Object.keys(parsed?.days ?? {})).toEqual(['mon']);
  });

  it('parses HH:MM strictly', () => {
    expect(minutesOf('09:00')).toBe(540);
    expect(minutesOf('23:59')).toBe(1439);
    expect(minutesOf('24:00')).toBeNull();
    expect(minutesOf('9:00')).toBeNull();
  });
});

describe('safeTimezone', () => {
  it('keeps a valid zone', () => {
    expect(safeTimezone('Asia/Tehran')).toBe('Asia/Tehran');
    expect(safeTimezone('UTC')).toBe('UTC');
  });

  it('falls back to UTC instead of throwing on a bad zone', () => {
    // A typo in a user profile must not take the whole endpoint down.
    expect(safeTimezone('Asia/babol')).toBe('UTC');
    expect(safeTimezone('Not/AZone')).toBe('UTC');
    expect(safeTimezone('')).toBe('UTC');
    expect(safeTimezone(null)).toBe('UTC');
    expect(safeTimezone(undefined)).toBe('UTC');
  });

  it('never throws when formatting with a bad zone', () => {
    expect(() => localParts(at('2026-12-07T08:00:00Z'), 'Asia/babol')).not.toThrow();
    expect(localParts(at('2026-12-07T08:00:00Z'), 'Asia/babol').dateKey).toBe('2026-12-07');
  });
});

describe('localParts', () => {
  it('derives the user’s local date and weekday', () => {
    // 2026-12-07 is a Monday; 08:00 UTC is 11:30 in Tehran.
    const parts = localParts(at('2026-12-07T08:00:00Z'), TZ);
    expect(parts.dateKey).toBe('2026-12-07');
    expect(parts.dayKey).toBe('mon');
    expect(parts.minutesOfDay).toBe(11 * 60 + 30);
  });

  it('rolls the date over at local midnight, not UTC midnight', () => {
    // 21:00 UTC on the 7th is 00:30 on the 8th in Tehran.
    const parts = localParts(at('2026-12-07T21:00:00Z'), TZ);
    expect(parts.dateKey).toBe('2026-12-08');
    expect(parts.minutesOfDay).toBe(30);
  });

  it('maps wall-clock minutes back to the right UTC instant', () => {
    const parts = localParts(at('2026-12-07T08:00:00Z'), TZ);
    // 09:00 local on the 7th is 05:30 UTC.
    expect(new Date(wallClockToUtc(parts, 9 * 60)).toISOString()).toBe('2026-12-07T05:30:00.000Z');
  });

  it('aligns derived boundaries to the minute, not to the current second', () => {
    // The wall clock is truncated to the minute; a 37.512s remainder used to
    // shift every working window, protected stretch and rest boundary forward
    // by that much — enough for free time to overlap protected time.
    const parts = localParts(at('2026-12-07T08:00:37.512Z'), TZ);
    expect(new Date(wallClockToUtc(parts, 9 * 60)).toISOString()).toBe('2026-12-07T05:30:00.000Z');
    expect(new Date(wallClockToUtc(parts, parts.minutesOfDay)).toISOString()).toBe('2026-12-07T08:00:00.000Z');
  });
});

describe('timeCapacity', () => {
  it('subtracts elapsed time inside the windows', () => {
    // Monday 11:30 local: 150 of the 240 morning minutes have elapsed.
    const result = timeCapacity({ rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy: [] });
    expect(result.source).toBe('WORKING_HOURS');
    expect(result.detail.planned_minutes).toBe(420); // 240 + 180, capped at 480
    expect(result.detail.elapsed_minutes).toBe(150);
    expect(result.time_minutes).toBe(420 - 150 - 15); // 255
  });

  it('subtracts fixed commitments that fall inside the windows', () => {
    const busy = [{ start: '2026-12-07T06:00:00Z', end: '2026-12-07T07:00:00Z' }]; // 09:30–10:30 local
    const result = timeCapacity({ rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy });
    expect(result.detail.busy_minutes).toBe(60);
    expect(result.time_minutes).toBe(420 - 150 - 60 - 15);
  });

  it('ignores commitments outside the working windows', () => {
    const busy = [{ start: '2026-12-07T02:00:00Z', end: '2026-12-07T03:00:00Z' }]; // 05:30–06:30 local
    const result = timeCapacity({ rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy });
    expect(result.detail.busy_minutes).toBe(0);
  });

  it('never goes below zero when the day is over-booked', () => {
    const busy = [{ start: '2026-12-07T05:00:00Z', end: '2026-12-07T15:00:00Z' }];
    const result = timeCapacity({ rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy });
    expect(result.time_minutes).toBe(0);
  });

  it('marks a missing rule as an assumption, not as 16 hours', () => {
    const result = timeCapacity({ rule: null, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy: [] });
    expect(result.source).toBe('DEFAULT_ASSUMPTION');
    expect(result.time_minutes).toBe(DEFAULT_CAPACITY_MINUTES);
    expect(result.confidence).toBeLessThan(0.5);
  });

  it('falls back to the assumption on a day with no windows', () => {
    // 2026-12-09 is a Wednesday — the rule only defines mon/tue.
    const result = timeCapacity({ rule, now: at('2026-12-09T08:00:00Z'), timezone: TZ, busy: [] });
    expect(result.source).toBe('DEFAULT_ASSUMPTION');
    expect(result.time_minutes).toBe(DEFAULT_CAPACITY_MINUTES);
  });

  it('respects daily_max_minutes as a ceiling', () => {
    const longRule = parseWorkingHours({ days: { mon: [{ start: '08:00', end: '20:00' }] }, daily_max_minutes: 300 });
    const result = timeCapacity({ rule: longRule, now: at('2026-12-07T03:00:00Z'), timezone: TZ, busy: [] });
    expect(result.detail.planned_minutes).toBe(720);
    expect(result.time_minutes).toBeLessThanOrEqual(300);
  });

  it('is reproducible: same inputs, same output', () => {
    const input = { rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy: [] };
    expect(timeCapacity(input)).toEqual(timeCapacity(input));
  });
});

describe('energyCapacity', () => {
  it('maps a check-in to a focused-work budget', () => {
    expect(energyCapacity('LOW').minutes).toBe(ENERGY_BUDGET_MINUTES.LOW);
    expect(energyCapacity('HIGH').minutes).toBe(ENERGY_BUDGET_MINUTES.HIGH);
    expect(energyCapacity('HIGH').source).toBe('CHECKIN');
  });

  it('stays unknown without a check-in — never MEDIUM', () => {
    expect(energyCapacity(null)).toEqual({ minutes: null, source: 'UNKNOWN' });
    expect(energyCapacity(undefined)).toEqual({ minutes: null, source: 'UNKNOWN' });
  });

  it('keeps energy independent from time', () => {
    const time = timeCapacity({ rule, now: at('2026-12-07T08:00:00Z'), timezone: TZ, busy: [] });
    expect(time.time_minutes).toBeGreaterThan(energyCapacity('LOW').minutes!);
  });
});
