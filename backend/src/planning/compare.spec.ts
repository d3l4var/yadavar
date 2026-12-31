import { comparePlans } from './compare';
import type { MethodChoice, ShapeCandidate } from './methods';

/** C-008 — the same snapshot, shaped by each method, side by side. */

const NOW = new Date('2026-12-09T08:00:00.000Z');
const WINDOW = { start: '2026-12-09T09:00:00.000Z', end: '2026-12-09T13:00:00.000Z' };

const task = (id: string, minutes: number, over: Partial<ShapeCandidate> = {}): ShapeCandidate => ({
  id,
  title: id,
  estimated_duration_minutes: minutes,
  score: 1,
  ...over,
});

const method = (type: MethodChoice['type'], configuration: Record<string, unknown> = {}): MethodChoice => ({ type, configuration });

const run = (methods: MethodChoice[], candidates: ShapeCandidate[], windows = [WINDOW]) =>
  comparePlans({ candidates, windows, methods, now: NOW });

describe('comparePlans', () => {
  const candidates = [task('a', 30), task('b', 30), task('c', 30), task('d', 30)];

  it('returns one summary per method, in the order asked', () => {
    const result = run([method('MIT'), method('FLEXIBLE')], candidates);
    expect(result.map((row) => row.method?.type)).toEqual(['MIT', 'FLEXIBLE']);
  });

  it('MIT caps the day at its max_items and says why the rest was left out', () => {
    const [mit] = run([method('MIT', { max_items: 2 })], candidates);
    expect(mit.scheduled_count).toBe(2);
    expect(mit.scheduled_minutes).toBe(60);
    expect(mit.skipped_count).toBe(2);
    expect(mit.skipped.every((row) => row.reason === 'not_mit')).toBe(true);
  });

  it('POMODORO counts the breaks in the span: 60 minutes of focus is 70 minutes of day', () => {
    const [pomodoro] = run([method('POMODORO', { focus_minutes: 25, break_minutes: 5 })], [task('a', 60)]);
    // ceil(60 / 25) = 3 slices, two 5-minute breaks between them.
    expect(pomodoro.scheduled_count).toBe(1);
    expect(pomodoro.scheduled_minutes).toBe(70);
    expect(pomodoro.items[0].minutes).toBe(70);
  });

  it('FLEXIBLE fits what the window holds and marks the overflow as no_room', () => {
    const [flexible] = run([method('FLEXIBLE', { max_items: 5 })], [task('a', 120), task('b', 120), task('c', 120)]);
    expect(flexible.scheduled_count).toBe(2);
    expect(flexible.scheduled_minutes).toBe(240);
    expect(flexible.skipped.map((row) => row.reason)).toContain('no_room');
  });

  it('with no free window every method schedules nothing', () => {
    const result = run([method('MIT'), method('FLEXIBLE')], candidates, []);
    expect(result.every((row) => row.scheduled_count === 0 && row.scheduled_minutes === 0)).toBe(true);
  });

  it('a null method falls back to the plain fit (planRecovery)', () => {
    const [plain] = comparePlans({ candidates: [task('a', 30)], windows: [WINDOW], methods: [null], now: NOW });
    expect(plain.method).toBeNull();
    expect(plain.scheduled_count).toBe(1);
  });
});
