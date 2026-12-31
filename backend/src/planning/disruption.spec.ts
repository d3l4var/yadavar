import { detectDisruptions, freeWindows, planRecovery, type DisruptionInput } from './disruption';

/** Deterministic tests for disruption detection and recovery planning. */

const NOW = new Date('2026-12-09T14:00:00.000Z');
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000);

const baseInput = (over: Partial<DisruptionInput> = {}): DisruptionInput => ({
  now: NOW,
  tasks: [],
  blocks: [],
  started_task_ids: [],
  capacity: { time_minutes: 240, source: 'WORKING_HOURS' },
  checkin: null,
  free_windows: [],
  ...over,
});

describe('detectDisruptions', () => {
  it('reports nothing when the day is on track', () => {
    expect(detectDisruptions(baseInput())).toEqual([]);
  });

  it('counts overdue work as pressure, not as a list of failures', () => {
    const result = detectDisruptions(
      baseInput({
        tasks: [
          { id: 'a', title: 'الف', status: 'READY', due_date: hours(-30) },
          { id: 'b', title: 'ب', status: 'READY', due_date: hours(-2) },
        ],
      }),
    );
    const overdue = result.find((item) => item.kind === 'OVERDUE_TASKS');
    expect(overdue).toBeDefined();
    expect(overdue?.severity).toBe('high'); // oldest is 30h late
    expect(overdue?.detail.count).toBe(2);
    expect(overdue?.message_key).toBe('disruption.overdue');
  });

  it('ignores terminal tasks when looking for overdue work', () => {
    const result = detectDisruptions(
      baseInput({ tasks: [{ id: 'a', title: 'الف', status: 'COMPLETED', due_date: hours(-48) }] }),
    );
    expect(result.find((item) => item.kind === 'OVERDUE_TASKS')).toBeUndefined();
  });

  it('flags a block that ended with nothing started', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [
          { id: 'b1', title: 'بلوک', start_at: hours(-3), end_at: hours(-2), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: ['t1'] },
        ],
      }),
    );
    const missed = result.find((item) => item.kind === 'MISSED_BLOCK');
    expect(missed?.detail.count).toBe(1);
  });

  it('does not flag a block whose task was started', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [
          { id: 'b1', title: 'بلوک', start_at: hours(-3), end_at: hours(-2), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: ['t1'] },
        ],
        started_task_ids: ['t1'],
      }),
    );
    expect(result.find((item) => item.kind === 'MISSED_BLOCK')).toBeUndefined();
  });

  it('does not flag an empty block — nothing was planned there', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [{ id: 'b1', title: 'بلوک', start_at: hours(-3), end_at: hours(-2), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: [] }],
      }),
    );
    expect(result.find((item) => item.kind === 'MISSED_BLOCK')).toBeUndefined();
  });

  it('does not flag a block that has not ended yet', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [{ id: 'b1', title: 'بلوک', start_at: hours(-1), end_at: hours(1), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: ['t1'] }],
      }),
    );
    expect(result.find((item) => item.kind === 'MISSED_BLOCK')).toBeUndefined();
  });

  it('detects a capacity drop against the declared time', () => {
    const result = detectDisruptions(baseInput({ checkin: { minutes_available: 45, energy: 'MEDIUM' } }));
    const drop = result.find((item) => item.kind === 'CAPACITY_DROP');
    expect(drop?.severity).toBe('medium');
    expect(drop?.detail).toMatchObject({ available_minutes: 45, planned_minutes: 240 });
  });

  it('treats very little time as a high-severity drop', () => {
    const result = detectDisruptions(baseInput({ checkin: { minutes_available: 20, energy: 'MEDIUM' } }));
    expect(result.find((item) => item.kind === 'CAPACITY_DROP')?.severity).toBe('high');
  });

  it('treats low energy as a mild capacity signal', () => {
    const result = detectDisruptions(baseInput({ checkin: { minutes_available: null, energy: 'LOW' } }));
    const drop = result.find((item) => item.kind === 'CAPACITY_DROP');
    expect(drop?.severity).toBe('low');
    expect(drop?.message_key).toBe('disruption.lowEnergy');
  });

  it('reports unplanned free time', () => {
    const result = detectDisruptions(baseInput({ free_windows: [{ start: hours(1), end: hours(2.5) }] }));
    const free = result.find((item) => item.kind === 'UNPLANNED_TIME');
    expect(free?.detail.free_minutes).toBe(90);
  });

  it('ignores short gaps', () => {
    const result = detectDisruptions(baseInput({ free_windows: [{ start: hours(1), end: hours(1.2) }] }));
    expect(result.find((item) => item.kind === 'UNPLANNED_TIME')).toBeUndefined();
  });

  it('orders the most severe disruption first', () => {
    const result = detectDisruptions(
      baseInput({
        tasks: [{ id: 'a', title: 'الف', status: 'READY', due_date: hours(-30) }],
        free_windows: [{ start: hours(1), end: hours(2) }],
      }),
    );
    expect(result[0].kind).toBe('OVERDUE_TASKS');
    expect(result[result.length - 1].severity).toBe('low');
  });

  it('is reproducible', () => {
    const input = baseInput({ tasks: [{ id: 'a', title: 'الف', status: 'READY', due_date: hours(-30) }] });
    expect(detectDisruptions(input)).toEqual(detectDisruptions(input));
  });

  // A-011 — the system built the load, so it is the system that says so first.
  it('flags a plan that asks for more minutes than the day has', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [
          { id: 'b1', title: 'بلوک', start_at: hours(0), end_at: hours(4), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: [] },
        ],
        tasks: [
          { id: 't1', title: 'کار بزرگ', status: 'READY', due_date: null, estimated_duration_minutes: 120, scheduled_slot_id: 'b1' },
          { id: 't2', title: 'کار دوم', status: 'READY', due_date: null, estimated_duration_minutes: 90, scheduled_slot_id: 'b1' },
        ],
        checkin: { minutes_available: 120, energy: 'MEDIUM' },
      }),
    );
    const overload = result.find((item) => item.kind === 'OVERLOAD');
    expect(overload).toBeDefined();
    expect(overload?.message_key).toBe('disruption.overload');
    expect(overload?.severity).toBe('high'); // 210 >= 1.5 × 120
    expect(overload?.detail.planned_minutes).toBe(210);
    expect(overload?.detail.available_minutes).toBe(120);
    expect(overload?.detail.over_by_minutes).toBe(90);
    expect(overload?.detail.task_ids).toEqual(['t1', 't2']);
  });

  it('stays quiet when the plan fits, and ignores tasks outside today', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [
          { id: 'b1', title: 'بلوک', start_at: hours(0), end_at: hours(4), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: [] },
        ],
        tasks: [
          { id: 't1', title: 'کار', status: 'READY', due_date: null, estimated_duration_minutes: 60, scheduled_slot_id: 'b1' },
          // Scheduled to another day's block — not part of today's load.
          { id: 't2', title: 'فردا', status: 'READY', due_date: null, estimated_duration_minutes: 300, scheduled_slot_id: 'other-day' },
        ],
        checkin: { minutes_available: 120, energy: 'MEDIUM' },
      }),
    );
    expect(result.find((item) => item.kind === 'OVERLOAD')).toBeUndefined();
  });

  it('falls back to the adaptive capacity when there is no check-in', () => {
    const result = detectDisruptions(
      baseInput({
        blocks: [
          { id: 'b1', title: 'بلوک', start_at: hours(0), end_at: hours(4), entry_type: 'FLEXIBLE_ACTIVITY', attached_task_ids: [] },
        ],
        tasks: [
          { id: 't1', title: 'کار', status: 'READY', due_date: null, estimated_duration_minutes: 200, scheduled_slot_id: 'b1' },
        ],
        capacity: { time_minutes: 180, source: 'ADAPTIVE' },
      }),
    );
    const overload = result.find((item) => item.kind === 'OVERLOAD');
    expect(overload?.severity).toBe('medium'); // 200 < 1.5 × 180
    expect(overload?.detail.available_minutes).toBe(180);
  });
});

describe('planRecovery', () => {
  const candidate = (id: string, minutes: number | null, score: number) => ({
    id,
    title: id,
    estimated_duration_minutes: minutes,
    score,
  });

  it('places the best-ranked task in the first window that fits', () => {
    const items = planRecovery({
      candidates: [candidate('a', 30, 0.9)],
      windows: [{ start: hours(1), end: hours(3) }],
    });
    expect(items).toHaveLength(1);
    expect(items[0].task_id).toBe('a');
    expect(new Date(items[0].start_at).toISOString()).toBe(hours(1).toISOString());
    expect(new Date(items[0].end_at).toISOString()).toBe(hours(1.5).toISOString());
  });

  it('fills a window with consecutive tasks without overlapping them', () => {
    const items = planRecovery({
      candidates: [candidate('a', 30, 0.9), candidate('b', 30, 0.8)],
      windows: [{ start: hours(1), end: hours(3) }],
    });
    expect(items.map((item) => item.task_id)).toEqual(['a', 'b']);
    expect(new Date(items[1].start_at).toISOString()).toBe(new Date(items[0].end_at).toISOString());
  });

  it('skips a task that cannot fit instead of squeezing it in', () => {
    const items = planRecovery({
      candidates: [candidate('big', 180, 0.9), candidate('small', 20, 0.5)],
      windows: [{ start: hours(1), end: hours(2) }],
    });
    expect(items.map((item) => item.task_id)).toEqual(['small']);
  });

  it('moves to the next window when the first is too small', () => {
    const items = planRecovery({
      candidates: [candidate('a', 45, 0.9)],
      windows: [
        { start: hours(1), end: hours(1.5) },
        { start: hours(3), end: hours(4) },
      ],
    });
    expect(new Date(items[0].start_at).toISOString()).toBe(hours(3).toISOString());
  });

  it('caps the number of proposed items', () => {
    const items = planRecovery({
      candidates: Array.from({ length: 10 }, (_, index) => candidate(`t${index}`, 10, 1 - index / 20)),
      windows: [{ start: hours(1), end: hours(6) }],
      max_items: 3,
    });
    expect(items).toHaveLength(3);
  });

  it('uses a default duration when the estimate is missing', () => {
    const items = planRecovery({
      candidates: [candidate('a', null, 0.9)],
      windows: [{ start: hours(1), end: hours(3) }],
      default_minutes: 25,
    });
    expect(new Date(items[0].end_at).getTime() - new Date(items[0].start_at).getTime()).toBe(25 * 60_000);
  });

  it('proposes nothing when there is no room', () => {
    expect(planRecovery({ candidates: [candidate('a', 60, 0.9)], windows: [] })).toEqual([]);
  });

  it('is deterministic', () => {
    const input = { candidates: [candidate('a', 30, 0.9)], windows: [{ start: hours(1), end: hours(3) }] };
    expect(planRecovery(input)).toEqual(planRecovery(input));
  });
});

describe('freeWindows', () => {
  it('clips the window to now', () => {
    const windows = freeWindows({
      windows: [{ start: hours(-2), end: hours(2) }],
      busy: [],
      now: NOW,
    });
    expect(windows).toHaveLength(1);
    expect(windows[0].start.toISOString()).toBe(NOW.toISOString());
  });

  it('removes fixed commitments from the middle', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(4) }],
      busy: [{ start: hours(1), end: hours(2) }],
      now: NOW,
    });
    expect(windows.map((w) => [w.start.toISOString(), w.end.toISOString()])).toEqual([
      [hours(0).toISOString(), hours(1).toISOString()],
      [hours(2).toISOString(), hours(4).toISOString()],
    ]);
  });

  it('drops gaps shorter than the minimum', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(4) }],
      busy: [{ start: hours(0.1), end: hours(1) }, { start: hours(1.05), end: hours(4) }],
      now: NOW,
      minimum_minutes: 30,
    });
    expect(windows).toEqual([]);
  });

  it('returns nothing when the day is already over', () => {
    expect(freeWindows({ windows: [{ start: hours(-4), end: hours(-1) }], busy: [], now: NOW })).toEqual([]);
  });

  it('reserves the rest a long block earns (REST_INCLUDED)', () => {
    // 90 minutes of work earns 15 minutes that the planner may not spend.
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(3) }],
      busy: [{ start: hours(0), end: hours(1.5) }],
      now: NOW,
      rest_minutes: 15,
    });
    expect(windows.map((w) => [w.start.toISOString(), w.end.toISOString()])).toEqual([
      [hours(1.75).toISOString(), hours(3).toISOString()],
    ]);
  });

  it('does not reserve a rest after a short block', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(3) }],
      busy: [{ start: hours(0), end: hours(0.5) }],
      now: NOW,
      rest_minutes: 15,
    });
    expect(windows.map((w) => [w.start.toISOString(), w.end.toISOString()])).toEqual([
      [hours(0.5).toISOString(), hours(3).toISOString()],
    ]);
  });

  it('honours a custom rest threshold', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(3) }],
      busy: [{ start: hours(0), end: hours(0.75) }],
      now: NOW,
      rest_minutes: 10,
      rest_after_minutes: 30,
    });
    expect(windows[0].start.toISOString()).toBe(hours(0.75 + 10 / 60).toISOString());
  });

  it('keeps protected time free of planned work (FREE_TIME_PROTECTED)', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(8) }],
      busy: [],
      now: NOW,
      protected_windows: [{ start: hours(3), end: hours(4) }],
    });
    expect(windows.map((w) => [w.start.toISOString(), w.end.toISOString()])).toEqual([
      [hours(0).toISOString(), hours(3).toISOString()],
      [hours(4).toISOString(), hours(8).toISOString()],
    ]);
  });

  it('does not invent a window when the rest runs past the end of the day', () => {
    const windows = freeWindows({
      windows: [{ start: hours(0), end: hours(2) }],
      busy: [{ start: hours(0), end: hours(2) }],
      now: NOW,
      rest_minutes: 30,
    });
    expect(windows).toEqual([]);
  });
});
