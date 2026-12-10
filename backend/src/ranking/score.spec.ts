import {
  DUE_NO_DATE,
  ENGINE_VERSION,
  TIE_BREAK,
  WEIGHTS_V1,
  replayRanks,
  replayScore,
  capacityComponent,
  dueComponent,
  energyComponent,
  historySummary,
  importanceComponent,
  rankTasks,
  scoreTask,
  validateWeights,
  type ExecutionEvent,
  type RankingContext,
  type TaskInput,
} from './score';

/**
 * Deterministic tests for the ranking engine — fixed clock, fixed inputs,
 * exact expectations. Nothing here touches a database: the formula must be
 * locked before it is wired to anything.
 */

const NOW = new Date('2026-12-09T12:00:00.000Z');
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3_600_000);

const baseTask = (over: Partial<TaskInput> = {}): TaskInput => ({
  id: 'task-1',
  status: 'READY',
  created_at: new Date('2026-12-01T08:00:00.000Z'),
  user_priority: 'HIGH',
  importance: 'MEDIUM',
  due_date: hoursFromNow(24),
  energy_level: 'MEDIUM',
  estimated_duration_minutes: 30,
  execution_events: [],
  ...over,
});

const ctx = (over: Partial<RankingContext> = {}): RankingContext => ({
  now: NOW,
  checkin: { energy: 'MEDIUM' },
  capacity: { time_minutes: 240, source: 'WORKING_HOURS', confidence: 0.9 },
  ...over,
});

describe('weights', () => {
  it('v1 sums to exactly 1', () => {
    expect(() => validateWeights(WEIGHTS_V1)).not.toThrow();
    const sum = Object.values(WEIGHTS_V1).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });

  it('rejects weights that do not sum to 1', () => {
    expect(() => validateWeights({ ...WEIGHTS_V1, p: 0.5 })).toThrow(/sum to 1/);
  });

  it('rejects negative weights', () => {
    expect(() => validateWeights({ ...WEIGHTS_V1, h: -0.1 })).toThrow(/non-negative/);
  });

  it('scoreTask refuses invalid weights instead of silently normalising', () => {
    expect(() => scoreTask(baseTask(), ctx(), { ...WEIGHTS_V1, i: 0.9 })).toThrow(/sum to 1/);
  });
});

describe('exact score', () => {
  it('matches the hand-computed value for a fully known task', () => {
    // P=1.0 (HIGH) · D=1-24/168=0.857 · I=0.6 (MEDIUM) · E=1.0 (match)
    // H=0.5 (no history) · C=1.0 (30m of 240m)
    // 0.25 + 0.1714 + 0.09 + 0.15 + 0.05 + 0.15 = 0.8614
    const result = scoreTask(baseTask(), ctx(), WEIGHTS_V1);
    expect(result.score).toBe(0.861);
    expect(result.components.p.value).toBe(1);
    expect(result.components.d.value).toBe(0.857);
    expect(result.components.i.value).toBe(0.6);
    expect(result.components.e.value).toBe(1);
    expect(result.components.h.value).toBe(0.5);
    expect(result.components.c.value).toBe(1);
  });

  it('is reproducible: same inputs, same output', () => {
    const task = baseTask();
    const first = scoreTask(task, ctx(), WEIGHTS_V1);
    const second = scoreTask(task, ctx(), WEIGHTS_V1);
    expect(second).toEqual(first);
  });

  it('exposes the engine version so a snapshot can be replayed', () => {
    expect(ENGINE_VERSION).toBe('p2.1.0');
  });
});

describe('D — due pressure moves with time', () => {
  const at = (hoursUntilDue: number) => dueComponent(baseTask({ due_date: hoursFromNow(hoursUntilDue) }), NOW, 0.2).value;

  it('is continuous and non-decreasing as the deadline approaches', () => {
    const series = [168, 120, 72, 24, 6, 1].map(at);
    for (let i = 1; i < series.length; i += 1) {
      expect(series[i]).toBeGreaterThanOrEqual(series[i - 1]);
    }
    expect(series[0]).toBe(0);
    expect(at(24)).toBe(0.857);
  });

  it('reaches 1 when overdue and stays there', () => {
    expect(at(0)).toBe(1);
    expect(at(-48)).toBe(1);
  });

  it('treats an unset due date as neutral, not as a penalty', () => {
    const component = dueComponent(baseTask({ due_date: null }), NOW, 0.2);
    expect(component.value).toBe(0.5);
    expect(component.value).toBe(DUE_NO_DATE);
    expect(component.state).toBe('unknown');
  });

  it('scores a task without a due date no lower than the same task due far away', () => {
    const unset = scoreTask(baseTask({ id: 'a', due_date: null }), ctx(), WEIGHTS_V1);
    const distant = scoreTask(baseTask({ id: 'b', due_date: hoursFromNow(24 * 30) }), ctx(), WEIGHTS_V1);
    expect(unset.components.d.value).toBe(0.5);
    expect(distant.components.d.value).toBeLessThan(0.5);
    expect(unset.score).toBeGreaterThan(distant.score);
    expect(unset.reasons).toContain('due_date_unset');
  });

  it('survives an invalid due date without producing NaN', () => {
    const component = dueComponent(baseTask({ due_date: 'not-a-date' }), NOW, 0.2);
    expect(Number.isNaN(component.value)).toBe(false);
    expect(component.value).toBe(0.5);
    expect(component.state).toBe('unknown');

    const scored = scoreTask(baseTask({ due_date: 'not-a-date' }), ctx(), WEIGHTS_V1);
    expect(Number.isNaN(scored.score)).toBe(false);
  });

  it('keeps a far deadline small but above zero', () => {
    const value = at(24 * 365);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(0.01);
  });
});

describe('I — importance is independent of user priority', () => {
  it('uses the neutral value when importance is unset, never user_priority', () => {
    const task = baseTask({ user_priority: 'HIGH', importance: null });
    const component = importanceComponent(task, 0.15);
    expect(component.value).toBe(0.5);
    expect(component.state).toBe('unknown');

    const scored = scoreTask(task, ctx(), WEIGHTS_V1);
    expect(scored.components.i.value).toBe(0.5);
    expect(scored.reasons).toContain('importance_unset');
  });

  it('ranks a HIGH-importance task above an unset one, all else equal', () => {
    const unset = scoreTask(baseTask({ id: 'a', importance: null }), ctx(), WEIGHTS_V1);
    const high = scoreTask(baseTask({ id: 'b', importance: 'HIGH' }), ctx(), WEIGHTS_V1);
    expect(high.score).toBeGreaterThan(unset.score);
    expect(high.score - unset.score).toBeCloseTo(0.15 * (1 - 0.5), 3);
  });
});

describe('E — energy fit', () => {
  it('rewards a match and punishes a two-step mismatch', () => {
    const task = baseTask({ energy_level: 'HIGH' });
    const matched = energyComponent(task, ctx({ checkin: { energy: 'HIGH' } }), 0.15);
    const adjacent = energyComponent(task, ctx({ checkin: { energy: 'MEDIUM' } }), 0.15);
    const far = energyComponent(task, ctx({ checkin: { energy: 'LOW' } }), 0.15);

    expect(matched.value).toBe(1);
    expect(adjacent.value).toBe(0.5);
    expect(far.value).toBe(0.1);
  });

  it('lowers the score when today’s energy does not match', () => {
    const task = baseTask({ energy_level: 'HIGH' });
    const high = scoreTask(task, ctx({ checkin: { energy: 'HIGH' } }), WEIGHTS_V1);
    const low = scoreTask(task, ctx({ checkin: { energy: 'LOW' } }), WEIGHTS_V1);
    expect(low.score).toBeLessThan(high.score);
    expect(high.score - low.score).toBeCloseTo(0.15 * 0.9, 3);
  });

  it('is neutral — not MEDIUM — when there is no check-in', () => {
    const component = energyComponent(baseTask({ energy_level: 'HIGH' }), ctx({ checkin: null }), 0.15);
    expect(component.value).toBe(0.5);
    expect(component.state).toBe('unknown');
    expect(scoreTask(baseTask(), ctx({ checkin: null }), WEIGHTS_V1).reasons).toContain('energy_unknown');
  });
});

describe('C — capacity fit', () => {
  it('is 1 when the task fits and falls as it does not', () => {
    const at = (duration: number, remaining: number) =>
      capacityComponent(baseTask({ estimated_duration_minutes: duration }), ctx({ capacity: { time_minutes: remaining, source: 'WORKING_HOURS', confidence: 0.9 } }), 0.15).value;

    expect(at(30, 240)).toBe(1);
    expect(at(240, 240)).toBe(1);
    expect(at(360, 240)).toBe(0.5);
    expect(at(480, 240)).toBe(0);
  });

  it('reports day_full when no time is left', () => {
    const scored = scoreTask(
      baseTask(),
      ctx({ capacity: { time_minutes: 0, source: 'WORKING_HOURS', confidence: 0.9 } }),
      WEIGHTS_V1,
    );
    expect(scored.components.c.value).toBe(0);
    expect(scored.reasons).toContain('day_full');
  });

  it('is neutral when capacity or duration is unknown', () => {
    expect(capacityComponent(baseTask(), ctx({ capacity: null }), 0.15).value).toBe(0.5);
    expect(capacityComponent(baseTask({ estimated_duration_minutes: null }), ctx(), 0.15).value).toBe(0.5);
  });

  it('marks a defaulted capacity as inferred and lowers confidence', () => {
    const measured = scoreTask(baseTask(), ctx(), WEIGHTS_V1);
    const assumed = scoreTask(
      baseTask(),
      ctx({ capacity: { time_minutes: 480, source: 'DEFAULT_ASSUMPTION', confidence: 0.3 } }),
      WEIGHTS_V1,
    );
    expect(assumed.components.c.state).toBe('inferred');
    expect(assumed.confidence).toBeLessThan(measured.confidence);
    expect(assumed.reasons).toContain('working_hours_not_configured');
  });
});

describe('H — history with Laplace smoothing', () => {
  const events = (...kinds: ExecutionEvent['kind'][]): ExecutionEvent[] =>
    kinds.map((kind, index) => ({ kind, occurred_at: new Date(NOW.getTime() - (kinds.length - index) * 3_600_000) }));

  it('is neutral with no history', () => {
    const summary = historySummary([], NOW);
    expect(summary.value).toBe(0.5);
    expect(summary.state).toBe('unknown');
  });

  it('applies the prior: one success is 2/3, one abandonment is 1/3', () => {
    expect(historySummary(events('STARTED', 'COMPLETED'), NOW).value).toBe(0.667);
    expect(historySummary(events('STARTED', 'ABANDONED'), NOW).value).toBe(0.333);
  });

  it('drops attempts that ended in BLOCKED instead of counting them as failures', () => {
    const summary = historySummary(events('STARTED', 'BLOCKED'), NOW);
    expect(summary.attempts).toBe(0);
    expect(summary.value).toBe(0.5);
    expect(summary.blocked).toBe(1);
  });

  it('does not treat PAUSED as a failure', () => {
    const paused = historySummary(events('STARTED', 'PAUSED'), NOW);
    expect(paused.attempts).toBe(1);
    expect(paused.completed).toBe(0);
    expect(paused.value).toBe(0.333);
  });

  it('lowers H after repeated abandonment but never to zero', () => {
    const summary = historySummary(events('STARTED', 'ABANDONED', 'STARTED', 'ABANDONED', 'STARTED', 'ABANDONED'), NOW);
    expect(summary.attempts).toBe(3);
    expect(summary.abandoned).toBe(3);
    expect(summary.value).toBe(0.2);
    expect(summary.value).toBeGreaterThan(0);
  });

  it('treats pause/resume as one attempt, not a new one', () => {
    // The whole point: coming back after a pause must not look like a failure.
    const summary = historySummary(events('STARTED', 'PAUSED', 'RESUMED', 'COMPLETED'), NOW);
    expect(summary.attempts).toBe(1);
    expect(summary.completed).toBe(1);
    expect(summary.value).toBe(0.667);
  });

  it('treats a second STARTED while the attempt is still open as a resume', () => {
    const summary = historySummary(events('STARTED', 'PAUSED', 'STARTED', 'COMPLETED'), NOW);
    expect(summary.attempts).toBe(1);
    expect(summary.completed).toBe(1);
  });

  it('counts a genuinely new attempt after a closed one', () => {
    const summary = historySummary(events('STARTED', 'ABANDONED', 'STARTED', 'COMPLETED'), NOW);
    expect(summary.attempts).toBe(2);
    expect(summary.completed).toBe(1);
    expect(summary.value).toBe(0.5);
  });

  it('does not reopen a closed attempt when RESUMED arrives late', () => {
    const summary = historySummary(events('STARTED', 'COMPLETED', 'RESUMED'), NOW);
    expect(summary.attempts).toBe(2); // the late RESUMED opens a fresh, open attempt
    expect(summary.completed).toBe(1);
  });

  it('ignores events older than the 90-day window', () => {
    const old: ExecutionEvent[] = [
      { kind: 'STARTED', occurred_at: new Date(NOW.getTime() - 120 * 86_400_000) },
      { kind: 'COMPLETED', occurred_at: new Date(NOW.getTime() - 120 * 86_400_000 + 60_000) },
    ];
    expect(historySummary(old, NOW).state).toBe('unknown');
  });
});

describe('confidence', () => {
  it('is 1 when every component is known', () => {
    const task = baseTask({ execution_events: [{ kind: 'STARTED', occurred_at: hoursFromNow(-2) }, { kind: 'COMPLETED', occurred_at: hoursFromNow(-1) }] });
    expect(scoreTask(task, ctx(), WEIGHTS_V1).confidence).toBe(1);
  });

  it('falls as components go unknown, proportionally to their weight', () => {
    const full = scoreTask(
      baseTask({ execution_events: [{ kind: 'STARTED', occurred_at: hoursFromNow(-2) }, { kind: 'COMPLETED', occurred_at: hoursFromNow(-1) }] }),
      ctx(),
      WEIGHTS_V1,
    );
    const missingImportance = scoreTask(
      baseTask({ importance: null, execution_events: [{ kind: 'STARTED', occurred_at: hoursFromNow(-2) }, { kind: 'COMPLETED', occurred_at: hoursFromNow(-1) }] }),
      ctx(),
      WEIGHTS_V1,
    );
    expect(missingImportance.confidence).toBeCloseTo(0.85, 3);
    expect(missingImportance.confidence).toBeLessThan(full.confidence);
  });

  it('keeps score and confidence independent outputs', () => {
    const scored = scoreTask(baseTask({ importance: null, energy_level: null }), ctx({ checkin: null }), WEIGHTS_V1);
    expect(typeof scored.score).toBe('number');
    expect(typeof scored.confidence).toBe('number');
    expect(scored.confidence).toBeLessThan(0.7);
    expect(scored.reasons).toEqual(expect.arrayContaining(['importance_unset', 'energy_unknown']));
  });
});

describe('positive reasons', () => {
  it('explains a fully-known task instead of staying silent', () => {
    const task = baseTask({
      user_priority: 'HIGH',
      due_date: hoursFromNow(12),
      energy_level: 'MEDIUM',
      execution_events: [{ kind: 'STARTED', occurred_at: hoursFromNow(-3) }, { kind: 'COMPLETED', occurred_at: hoursFromNow(-2) }],
    });
    const scored = scoreTask(task, ctx(), WEIGHTS_V1);

    expect(scored.reasons).toContain('high_priority');
    expect(scored.reasons).toContain('due_soon');
    expect(scored.reasons).toContain('energy_match');
    expect(scored.reasons).toContain('fits_capacity');
    expect(scored.reasons).toContain('good_history');
    // and no caveat, because nothing is missing
    expect(scored.reasons).not.toContain('importance_unset');
    expect(scored.confidence).toBe(1);
  });

  it('does not claim a match when the data is missing', () => {
    const scored = scoreTask(baseTask({ energy_level: null }), ctx({ checkin: null }), WEIGHTS_V1);
    expect(scored.reasons).not.toContain('energy_match');
    expect(scored.reasons).toContain('energy_unknown');
  });
});

describe('replay (snapshot reproducibility)', () => {
  it('recomputes the exact score from the stored components', () => {
    const scored = scoreTask(baseTask(), ctx(), WEIGHTS_V1);
    expect(replayScore(scored)).toBe(scored.score);
  });

  it('recomputes the exact order from the stored items', () => {
    const result = rankTasks(
      [
        baseTask({ id: 'a', due_date: hoursFromNow(48) }),
        baseTask({ id: 'b', due_date: hoursFromNow(24) }),
        baseTask({ id: 'c', due_date: null }),
      ],
      ctx(),
      WEIGHTS_V1,
    );

    const stored = result.ready.map((item) => {
      const task = [baseTask({ id: 'a', due_date: hoursFromNow(48) }), baseTask({ id: 'b', due_date: hoursFromNow(24) }), baseTask({ id: 'c', due_date: null })].find(
        (candidate) => candidate.id === item.task_id,
      )!;
      return {
        task_id: item.task_id,
        score: item.score,
        due_at: task.due_date ? new Date(task.due_date).toISOString() : null,
        created_at: new Date(task.created_at).toISOString(),
      };
    });

    expect(replayRanks(stored)).toEqual(result.ready.map((item) => item.task_id));
  });

  it('documents the tie-break rule that replay relies on', () => {
    expect(TIE_BREAK).toBe('score_desc,due_asc_null_last,created_asc,id_asc');
  });
});

describe('rankTasks', () => {
  it('drops terminal tasks and separates blocked ones', () => {
    const result = rankTasks(
      [
        baseTask({ id: 'ready' }),
        baseTask({ id: 'done', status: 'COMPLETED' }),
        baseTask({ id: 'gone', status: 'CANCELED' }),
        baseTask({ id: 'arch', status: 'ARCHIVED' }),
        baseTask({ id: 'blocked', status: 'BLOCKED' }),
        baseTask({ id: 'stuck', status: 'STUCK' }),
      ],
      ctx(),
      WEIGHTS_V1,
    );

    expect(result.ready.map((item) => item.task_id)).toEqual(['ready']);
    expect(result.excluded).toBe(3);
    expect(result.blocked.map((item) => item.task_id).sort()).toEqual(['blocked', 'stuck']);
    expect(result.blocked.every((item) => item.unblock_hint.length > 0)).toBe(true);
  });

  it('assigns 1-based ranks ordered by score', () => {
    const result = rankTasks(
      [
        baseTask({ id: 'low', user_priority: 'LOW', importance: 'LOW' }),
        baseTask({ id: 'high', user_priority: 'HIGH', importance: 'HIGH' }),
        baseTask({ id: 'mid', user_priority: 'MEDIUM', importance: 'MEDIUM' }),
      ],
      ctx(),
      WEIGHTS_V1,
    );
    expect(result.ready.map((item) => item.task_id)).toEqual(['high', 'mid', 'low']);
    expect(result.ready.map((item) => item.rank)).toEqual([1, 2, 3]);
  });

  it('breaks ties deterministically: earlier due date, then creation, then id', () => {
    const same = { user_priority: 'MEDIUM' as const, importance: 'MEDIUM' as const, energy_level: 'MEDIUM' as const, estimated_duration_minutes: 30 };
    const result = rankTasks(
      [
        baseTask({ id: 'c', due_date: hoursFromNow(48), created_at: new Date('2026-12-01T08:00:00Z'), ...same }),
        baseTask({ id: 'a', due_date: hoursFromNow(24), created_at: new Date('2026-12-01T08:00:00Z'), ...same }),
        baseTask({ id: 'b', due_date: null, created_at: new Date('2026-12-01T08:00:00Z'), ...same }),
      ],
      ctx(),
      WEIGHTS_V1,
    );
    // 'a' is due soonest; 'b' has no due date and sorts last among equals.
    expect(result.ready[0].task_id).toBe('a');
    expect(result.ready[result.ready.length - 1].task_id).toBe('b');
  });

  it('is stable across runs', () => {
    const tasks = [baseTask({ id: 'x' }), baseTask({ id: 'y', user_priority: 'LOW' })];
    expect(rankTasks(tasks, ctx(), WEIGHTS_V1)).toEqual(rankTasks(tasks, ctx(), WEIGHTS_V1));
  });

  it('flags a task that sits inside a fixed block right now', () => {
    const result = rankTasks([baseTask({ id: 't', scheduled_slot_id: 'slot-1' })], ctx({ inFixedBlock: ['t'] }), WEIGHTS_V1);
    expect(result.ready[0].flags).toContain('in_fixed_block');
  });
});
