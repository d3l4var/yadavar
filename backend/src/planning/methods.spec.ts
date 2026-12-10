import {
  DEFAULT_MIT_ITEMS,
  METHOD_PRECEDENCE,
  activeMethod,
  quadrant,
  shapePlan,
  type MethodChoice,
  type ShapeCandidate,
} from './methods';

/**
 * P2.5 — the methods are pure, so they are tested without a database, a clock or
 * an HTTP server. Each test asserts a difference the user would notice.
 */

const NOW = new Date('2026-12-10T09:00:00.000Z');
const at = (hoursFromNow: number) => new Date(NOW.getTime() + hoursFromNow * 3_600_000);

const candidate = (id: string, minutes: number, extra: Partial<ShapeCandidate> = {}): ShapeCandidate => ({
  id,
  title: id,
  estimated_duration_minutes: minutes,
  score: 1,
  ...extra,
});

const window = (fromHours: number, toHours: number) => ({ start: at(fromHours), end: at(toHours) });

const method = (type: MethodChoice['type'], configuration: Record<string, unknown> = {}): MethodChoice => ({ type, configuration });

describe('activeMethod', () => {
  it('keeps the neutral method in charge while it is enabled', () => {
    // A new account has three enabled at once: choosing a method replaces the
    // list, so an unchosen account must keep the behaviour it already had.
    const choice = activeMethod([
      { method_type: 'FLEXIBLE', is_enabled: true },
      { method_type: 'MIT', is_enabled: true, configuration: { max_items: 2 } },
      { method_type: 'TIME_BLOCKING', is_enabled: true },
    ]);
    expect(choice?.type).toBe('TIME_BLOCKING');
  });

  it('applies the chosen method once it is the only one enabled', () => {
    const choice = activeMethod([{ method_type: 'MIT', is_enabled: true, configuration: { max_items: 2 } }]);
    expect(choice?.type).toBe('MIT');
    expect(choice?.configuration).toEqual({ max_items: 2 });
  });

  it('ignores disabled methods and unknown types', () => {
    expect(activeMethod([{ method_type: 'MIT', is_enabled: false }, { method_type: 'NOPE', is_enabled: true }])).toBeNull();
    expect(activeMethod([])).toBeNull();
    expect(activeMethod(null)).toBeNull();
  });

  it('keeps the precedence list in one place', () => {
    expect(METHOD_PRECEDENCE[0]).toBe('TIME_BLOCKING');
    expect(METHOD_PRECEDENCE).toHaveLength(6);
  });
});

describe('shapePlan without a method', () => {
  it('behaves exactly like the plain greedy fit', () => {
    const result = shapePlan({
      candidates: [candidate('a', 30), candidate('b', 30)],
      windows: [window(0, 2)],
      method: null,
      now: NOW,
    });
    expect(result.items.map((item) => item.task_id)).toEqual(['a', 'b']);
    expect(result.method).toBeNull();
    expect(result.skipped).toEqual([]);
  });
});

describe('MIT', () => {
  it('plans only the most important tasks and says what it left out', () => {
    const candidates = ['a', 'b', 'c', 'd', 'e'].map((id, index) => candidate(id, 20, { score: 10 - index }));
    const result = shapePlan({ candidates, windows: [window(0, 5)], method: method('MIT'), now: NOW });

    expect(result.items).toHaveLength(DEFAULT_MIT_ITEMS);
    expect(result.items.map((item) => item.task_id)).toEqual(['a', 'b', 'c']);
    expect(result.skipped).toEqual([
      { task_id: 'd', reason: 'not_mit' },
      { task_id: 'e', reason: 'not_mit' },
    ]);
  });

  it('honours a configured cap', () => {
    const candidates = ['a', 'b', 'c'].map((id) => candidate(id, 20));
    const result = shapePlan({ candidates, windows: [window(0, 5)], method: method('MIT', { max_items: 1 }), now: NOW });
    expect(result.items.map((item) => item.task_id)).toEqual(['a']);
    expect(result.skipped.map((entry) => entry.task_id)).toEqual(['b', 'c']);
  });

  it('reports a kept task that does not fit as no_room, not as not_mit', () => {
    const result = shapePlan({
      candidates: [candidate('a', 90), candidate('b', 20)],
      windows: [window(0, 1)],
      method: method('MIT', { max_items: 2 }),
      now: NOW,
    });
    expect(result.items.map((item) => item.task_id)).toEqual(['b']);
    expect(result.skipped).toEqual([{ task_id: 'a', reason: 'no_room' }]);
  });
});

describe('Eisenhower', () => {
  it('orders by quadrant before score', () => {
    const candidates = [
      candidate('neither', 15, { score: 99 }),
      candidate('urgent', 15, { score: 50, due_at: at(10) }),
      candidate('important', 15, { score: 40, priority: 'HIGH' }),
      candidate('both', 15, { score: 1, due_at: at(2), priority: 'URGENT' }),
    ];
    const result = shapePlan({ candidates, windows: [window(0, 8)], method: method('EISENHOWER'), now: NOW });
    expect(result.items.map((item) => item.task_id)).toEqual(['both', 'important', 'urgent', 'neither']);
  });

  it('classifies the four quadrants', () => {
    expect(quadrant(candidate('a', 10, { due_at: at(1), importance: 'HIGH' }), NOW)).toBe(0);
    expect(quadrant(candidate('b', 10, { importance: 'HIGH' }), NOW)).toBe(1);
    expect(quadrant(candidate('c', 10, { due_at: at(-5) }), NOW)).toBe(2);
    expect(quadrant(candidate('d', 10), NOW)).toBe(3);
  });
});

describe('Pomodoro', () => {
  it('reserves the breaks inside the block', () => {
    // 60 minutes at 25/5 is three slices and two breaks: 70 minutes occupied.
    const result = shapePlan({
      candidates: [candidate('a', 60)],
      windows: [window(0, 3)],
      method: method('POMODORO'),
      now: NOW,
    });
    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    expect(new Date(item.end_at).getTime() - new Date(item.start_at).getTime()).toBe(70 * 60_000);
  });

  it('refuses to split one task across two windows', () => {
    // 70 occupied minutes, but the only window is 60: skipped, never squeezed.
    const result = shapePlan({
      candidates: [candidate('a', 60)],
      windows: [window(0, 1)],
      method: method('POMODORO'),
      now: NOW,
    });
    expect(result.items).toEqual([]);
    expect(result.skipped).toEqual([{ task_id: 'a', reason: 'no_room' }]);
  });

  it('packs the next task after the previous block, breaks included', () => {
    const result = shapePlan({
      candidates: [candidate('a', 25), candidate('b', 25)],
      windows: [window(0, 3)],
      method: method('POMODORO'),
      now: NOW,
    });
    expect(result.items).toHaveLength(2);
    const firstEnd = new Date(result.items[0].end_at).getTime();
    expect(new Date(result.items[1].start_at).getTime()).toBe(firstEnd);
  });
});

describe('Energy-based', () => {
  it('spends the peak hours first when a pattern is known', () => {
    // Two windows; the later one overlaps the learned peak (18:00–21:00 local).
    const windows = [window(0, 2), window(9, 12)];
    const result = shapePlan({
      candidates: [candidate('a', 30)],
      windows,
      method: method('ENERGY_BASED'),
      now: NOW,
      peak_hours: { from: 18, to: 21 },
      timezone_offset_ms: 0,
    });
    const start = new Date(result.items[0].start_at);
    expect(start.getUTCHours()).toBe(18);
  });

  it('falls back to the plain fit without a pattern', () => {
    const windows = [window(0, 2), window(9, 12)];
    const result = shapePlan({
      candidates: [candidate('a', 30)],
      windows,
      method: method('ENERGY_BASED'),
      now: NOW,
      peak_hours: null,
    });
    expect(new Date(result.items[0].start_at).getTime()).toBe(windows[0].start.getTime());
  });
});

describe('Time blocking', () => {
  it('is the previous behaviour: one block per task, in order', () => {
    const result = shapePlan({
      candidates: [candidate('a', 45), candidate('b', 45)],
      windows: [window(0, 1), window(2, 4)],
      method: method('TIME_BLOCKING'),
      now: NOW,
    });
    expect(result.items.map((item) => item.task_id)).toEqual(['a', 'b']);
    expect(result.method).toEqual({ type: 'TIME_BLOCKING', configuration: {}, applied: true });
  });
});
