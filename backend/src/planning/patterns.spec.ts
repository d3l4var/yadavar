import { buildPatterns, localParts, MINIMUM_PATTERN_SAMPLES } from './patterns';

/** Deterministic tests for behavioural pattern reporting. */

const at = (iso: string) => new Date(iso);

describe('localParts', () => {
  it('resolves the local hour and weekday in the given timezone', () => {
    // 2026-12-09T18:30Z is 22:00 in Tehran (UTC+3:30) — Wednesday.
    expect(localParts(at('2026-12-09T18:30:00Z'), 'Asia/Tehran')).toEqual({ hour: 22, weekday: 3 });
  });

  it('returns null for an invalid timezone instead of throwing', () => {
    expect(localParts(at('2026-12-09T18:30:00Z'), 'Mars/Olympus')).toBeNull();
  });
});

describe('buildPatterns', () => {
  const task = (completed: string | null, created = '2026-12-09T08:00:00Z', started: string | null = null) => ({
    created_at: created,
    completed_at: completed,
    started_at: started,
  });

  it('says so when there is not enough history', () => {
    const patterns = buildPatterns([task('2026-12-09T10:00:00Z'), task('2026-12-09T11:00:00Z')], 'Asia/Tehran');
    expect(patterns.state).toBe('not_enough_history');
    expect(patterns.samples).toBe(2);
    expect(patterns.minimum_samples).toBe(MINIMUM_PATTERN_SAMPLES);
    // the counts are still reported — only the verdict is withheld
    expect(patterns.hourly.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(2);
  });

  it('buckets completions by local hour, not UTC', () => {
    // 18:30Z = 22:00 Tehran → bucket 21–24; 07:00Z = 10:30 Tehran → bucket 09–12.
    const patterns = buildPatterns(
      [
        task('2026-12-09T18:30:00Z'),
        task('2026-12-09T18:45:00Z'),
        task('2026-12-09T07:00:00Z'),
        task('2026-12-10T18:10:00Z'),
        task('2026-12-10T18:20:00Z'),
      ],
      'Asia/Tehran',
    );
    expect(patterns.state).toBe('learned');
    expect(patterns.hourly.find((bucket) => bucket.from === 21)?.count).toBe(4);
    expect(patterns.hourly.find((bucket) => bucket.from === 9)?.count).toBe(1);
    expect(patterns.hourly.find((bucket) => bucket.from === 21)?.share).toBe(0.8);
  });

  it('counts weekdays in the local calendar', () => {
    const patterns = buildPatterns(
      Array.from({ length: 5 }, () => task('2026-12-09T18:30:00Z')), // Wednesday in Tehran
      'Asia/Tehran',
    );
    expect(patterns.weekday.find((bucket) => bucket.day === 'wed')?.count).toBe(5);
    expect(patterns.weekday.find((bucket) => bucket.day === 'thu')?.count).toBe(0);
  });

  it('reports the median delay between creating and starting a task', () => {
    const patterns = buildPatterns(
      [
        task('2026-12-09T12:00:00Z', '2026-12-09T08:00:00Z', '2026-12-09T08:30:00Z'),
        task('2026-12-09T12:00:00Z', '2026-12-09T08:00:00Z', '2026-12-09T09:00:00Z'),
        task('2026-12-09T12:00:00Z', '2026-12-09T08:00:00Z', '2026-12-09T10:00:00Z'),
      ],
      'Asia/Tehran',
    );
    expect(patterns.start_delay_minutes).toEqual({ median: 60, samples: 3 });
  });

  it('ignores a start that happened before the task existed', () => {
    const patterns = buildPatterns([task('2026-12-09T12:00:00Z', '2026-12-09T08:00:00Z', '2026-12-09T07:00:00Z')], 'Asia/Tehran');
    expect(patterns.start_delay_minutes.samples).toBe(0);
  });

  it('ignores unparseable dates instead of counting them as midnight', () => {
    const patterns = buildPatterns(
      [{ created_at: 'not-a-date', completed_at: 'also-not', started_at: null }],
      'Asia/Tehran',
    );
    expect(patterns.samples).toBe(0);
    expect(patterns.hourly.every((bucket) => bucket.count === 0)).toBe(true);
  });
});
