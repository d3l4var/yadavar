/**
 * P2.1 — Adaptive Task Ranking: pure scoring engine.
 *
 * No database, no clock, no I/O: every function takes `now` and its inputs
 * explicitly, so a score can be reproduced bit-for-bit from a stored snapshot
 * (spec §13). The engine never invents data — a missing input yields the
 * neutral value plus an explicit reason.
 *
 * Weights are NOT defaulted here. The caller must pass the active version from
 * `ranking_weights`; `WEIGHTS_V1` exists only to seed that table.
 */

export const ENGINE_VERSION = 'p2.1.0';

/** Documented in every snapshot so the order can be rebuilt without guessing. */
export const TIE_BREAK = 'score_desc,due_asc_null_last,created_asc,id_asc';

/** Seed value for `ranking_weights` v1 — never used as an implicit default. */
export const WEIGHTS_V1: RankingWeights = { p: 0.25, d: 0.2, i: 0.15, e: 0.15, h: 0.1, c: 0.15 };

export interface RankingWeights {
  p: number;
  d: number;
  i: number;
  e: number;
  h: number;
  c: number;
}

export type Level = 'LOW' | 'MEDIUM' | 'HIGH';
export type ComponentState = 'known' | 'inferred' | 'unknown';
export type ComponentKey = keyof RankingWeights;

export interface Component {
  value: number;
  weight: number;
  state: ComponentState;
  raw: unknown;
}

export type ExecutionKind = 'STARTED' | 'RESUMED' | 'PAUSED' | 'ABANDONED' | 'COMPLETED' | 'BLOCKED';

export interface ExecutionEvent {
  kind: ExecutionKind;
  occurred_at: Date | string;
}

export interface TaskInput {
  id: string;
  status: string;
  created_at: Date | string;
  user_priority?: Level | null;
  importance?: Level | null;
  due_date?: Date | string | null;
  energy_level?: Level | null;
  estimated_duration_minutes?: number | null;
  scheduled_slot_id?: string | null;
  execution_events?: ExecutionEvent[];
}

export interface CapacityInput {
  time_minutes: number;
  source: 'WORKING_HOURS' | 'DEFAULT_ASSUMPTION' | 'UNKNOWN';
  confidence: number;
}

export interface RankingContext {
  now: Date;
  checkin?: { energy?: Level | null } | null;
  capacity?: CapacityInput | null;
  /** Ids of entries that are fixed commitments right now. */
  inFixedBlock?: string[];
}

export interface ScoredTask {
  task_id: string;
  rank: number;
  score: number;
  confidence: number;
  components: Record<ComponentKey, Component>;
  reasons: string[];
  flags: string[];
}

export interface BlockedTask {
  task_id: string;
  status: string;
  unblock_hint: string;
}

export interface RankingResult {
  ready: ScoredTask[];
  blocked: BlockedTask[];
  excluded: number;
}

// ---------------------------------------------------------------- constants

export const NEUTRAL = 0.5;
export const DUE_HORIZON_HOURS = 168; // 7 days
/** Unset due date is neutral: no penalty, no reward (spec §2.2). */
export const DUE_NO_DATE = NEUTRAL;
export const HISTORY_WINDOW_DAYS = 90;
export const HISTORY_MAX_ATTEMPTS = 10;
export const ENERGY_STEP: Record<Level, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
export const ENERGY_FIT_BY_DISTANCE = [1, 0.5, 0.1];
export const PRIORITY_VALUE: Record<Level, number> = { HIGH: 1, MEDIUM: 0.6, LOW: 0.2 };
export const IMPORTANCE_VALUE: Record<Level, number> = { HIGH: 1, MEDIUM: 0.6, LOW: 0.25 };

const TERMINAL = new Set(['COMPLETED', 'CANCELED', 'ARCHIVED']);
const BLOCKED_STATUS = new Set(['BLOCKED', 'STUCK']);

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 1000) / 1000;
const toDate = (d: Date | string) => (d instanceof Date ? d : new Date(d));

// ---------------------------------------------------------------- weights

export function validateWeights(weights: RankingWeights): void {
  const keys: ComponentKey[] = ['p', 'd', 'i', 'e', 'h', 'c'];
  for (const key of keys) {
    const value = weights[key];
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
      throw new Error(`weight "${key}" must be a non-negative number`);
    }
  }
  const sum = keys.reduce((total, key) => total + weights[key], 0);
  if (Math.abs(sum - 1) > 1e-9) throw new Error(`weights must sum to 1 (got ${sum})`);
}

// ---------------------------------------------------------------- components

/** P — user priority. Missing → neutral, never inferred from importance. */
export function priorityComponent(task: TaskInput, weight: number): Component {
  if (!task.user_priority) return { value: NEUTRAL, weight, state: 'unknown', raw: null };
  return { value: PRIORITY_VALUE[task.user_priority], weight, state: 'known', raw: task.user_priority };
}

/** I — importance. Missing → neutral; never falls back to user_priority. */
export function importanceComponent(task: TaskInput, weight: number): Component {
  if (!task.importance) return { value: NEUTRAL, weight, state: 'unknown', raw: null };
  return { value: IMPORTANCE_VALUE[task.importance], weight, state: 'known', raw: task.importance };
}

/**
 * D — due pressure, continuous. Overdue → 1, no due date → 0.3 (not punished),
 * beyond the horizon → approaches 0 without ever being zeroed out.
 */
export function dueComponent(task: TaskInput, now: Date, weight: number): Component {
  if (!task.due_date) return { value: DUE_NO_DATE, weight, state: 'unknown', raw: null };
  const due = toDate(task.due_date);
  // Bad data must not poison the score with NaN: treat it as "unknown".
  if (Number.isNaN(due.getTime())) return { value: DUE_NO_DATE, weight, state: 'unknown', raw: null };
  const hours = (due.getTime() - now.getTime()) / 36e5;
  if (hours <= 0) return { value: 1, weight, state: 'known', raw: due.toISOString() };
  return {
    value: round(clamp01(1 - hours / DUE_HORIZON_HOURS)),
    weight,
    state: 'known',
    raw: due.toISOString(),
  };
}

/** E — energy fit between the task's demand and today's check-in. */
export function energyComponent(task: TaskInput, ctx: RankingContext, weight: number): Component {
  const available = ctx.checkin?.energy ?? null;
  if (!available || !task.energy_level) {
    return { value: NEUTRAL, weight, state: 'unknown', raw: { task: task.energy_level ?? null, checkin: available } };
  }
  const distance = Math.abs(ENERGY_STEP[task.energy_level] - ENERGY_STEP[available]);
  return {
    value: ENERGY_FIT_BY_DISTANCE[Math.min(distance, 2)],
    weight,
    state: 'known',
    raw: { task: task.energy_level, checkin: available },
  };
}

export interface HistorySummary {
  attempts: number;
  completed: number;
  abandoned: number;
  blocked: number;
  value: number;
  state: ComponentState;
}

/**
 * H — historical performance with Laplace smoothing.
 *
 * An attempt is one STARTED. It counts as a success when a COMPLETED follows.
 * PAUSED and ABANDONED are not failures — they simply do not add a success.
 * An attempt interrupted by BLOCKED is dropped entirely: an external obstacle
 * must not damage the user's record.
 */
export function historySummary(events: ExecutionEvent[] = [], now: Date = new Date()): HistorySummary {
  const windowStart = now.getTime() - HISTORY_WINDOW_DAYS * 86_400_000;
  const ordered = [...events]
    .map((event) => ({ kind: event.kind, at: toDate(event.occurred_at) }))
    .filter((event) => event.at.getTime() >= windowStart)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  /**
   * An attempt is one continuous effort. It opens on STARTED and stays open
   * through PAUSED and RESUMED; only COMPLETED / ABANDONED / BLOCKED close it.
   * A STARTED (or RESUMED) that arrives while an attempt is still open is a
   * continuation, not a second attempt — otherwise every pause would silently
   * count as a failure and drag the user's history down.
   */
  type Attempt = { completed: boolean; blocked: boolean; closed: boolean; pauses: number };
  const attempts: Attempt[] = [];
  let abandoned = 0;
  let blockedCount = 0;

  const openAttempt = (): Attempt | undefined => {
    const current = attempts[attempts.length - 1];
    return current && !current.closed ? current : undefined;
  };

  for (const event of ordered) {
    const current = openAttempt();
    switch (event.kind) {
      case 'STARTED':
      case 'RESUMED':
        if (!current) attempts.push({ completed: false, blocked: false, closed: false, pauses: 0 });
        break;
      case 'PAUSED':
        if (current) current.pauses += 1;
        break;
      case 'COMPLETED':
        if (current) {
          current.completed = true;
          current.closed = true;
        }
        break;
      case 'ABANDONED':
        if (current) current.closed = true;
        abandoned += 1;
        break;
      case 'BLOCKED':
        if (current) {
          current.blocked = true;
          current.closed = true;
        }
        blockedCount += 1;
        break;
      default:
        break;
    }
  }

  const counted = attempts.filter((attempt) => !attempt.blocked).slice(-HISTORY_MAX_ATTEMPTS);
  const n = counted.length;
  const c = counted.filter((attempt) => attempt.completed).length;

  return {
    attempts: n,
    completed: c,
    abandoned,
    blocked: blockedCount,
    value: n === 0 ? NEUTRAL : round((c + 1) / (n + 2)),
    state: n === 0 ? 'unknown' : 'known',
  };
}

/** C — capacity fit: does the task fit the time actually left today? */
export function capacityComponent(task: TaskInput, ctx: RankingContext, weight: number): Component {
  const capacity = ctx.capacity;
  const duration = task.estimated_duration_minutes;
  if (!capacity || capacity.source === 'UNKNOWN' || duration == null) {
    return { value: NEUTRAL, weight, state: 'unknown', raw: { duration: duration ?? null, capacity: capacity ?? null } };
  }
  const remaining = capacity.time_minutes;
  const state: ComponentState = capacity.source === 'DEFAULT_ASSUMPTION' ? 'inferred' : 'known';
  const raw = `${duration}m of ${remaining}m`;
  if (remaining <= 0) return { value: 0, weight, state, raw };
  if (duration <= remaining) return { value: 1, weight, state, raw };
  return { value: round(clamp01(1 - (duration - remaining) / remaining)), weight, state, raw };
}

// ---------------------------------------------------------------- scoring

const REASONS: Record<string, string> = {
  priority_unset: 'priority_unset',
  due_date_unset: 'due_date_unset',
  importance_unset: 'importance_unset',
  energy_unknown: 'energy_unknown',
  capacity_unknown: 'capacity_unknown',
  no_history: 'no_history',
  working_hours_not_configured: 'working_hours_not_configured',
  day_full: 'day_full',
  in_fixed_block: 'in_fixed_block',
  // Positive reasons — a fully-known task still has to explain itself.
  high_priority: 'high_priority',
  due_soon: 'due_soon',
  energy_match: 'energy_match',
  fits_capacity: 'fits_capacity',
  good_history: 'good_history',
};

export function scoreTask(task: TaskInput, ctx: RankingContext, weights: RankingWeights): ScoredTask {
  validateWeights(weights);

  const components: Record<ComponentKey, Component> = {
    p: priorityComponent(task, weights.p),
    d: dueComponent(task, ctx.now, weights.d),
    i: importanceComponent(task, weights.i),
    e: energyComponent(task, ctx, weights.e),
    h: (() => {
      const summary = historySummary(task.execution_events, ctx.now);
      return { value: summary.value, weight: weights.h, state: summary.state, raw: `${summary.completed}/${summary.attempts}` };
    })(),
    c: capacityComponent(task, ctx, weights.c),
  };

  const reasons: string[] = [];
  if (components.p.state === 'unknown') reasons.push(REASONS.priority_unset);
  if (components.d.state === 'unknown') reasons.push(REASONS.due_date_unset);
  if (components.i.state === 'unknown') reasons.push(REASONS.importance_unset);
  if (components.e.state === 'unknown') reasons.push(REASONS.energy_unknown);
  if (components.c.state === 'unknown') reasons.push(REASONS.capacity_unknown);
  if (components.h.state === 'unknown') reasons.push(REASONS.no_history);
  if (ctx.capacity?.source === 'DEFAULT_ASSUMPTION') reasons.push(REASONS.working_hours_not_configured);
  if (components.c.state !== 'unknown' && components.c.value === 0) reasons.push(REASONS.day_full);

  // Why *this* task, not only what is uncertain about it. Without these, a
  // task whose data is complete would be offered with no explanation at all.
  if (components.p.state === 'known' && components.p.value >= 1) reasons.push(REASONS.high_priority);
  if (task.due_date && components.d.value >= 0.5) reasons.push(REASONS.due_soon);
  if (components.e.state === 'known' && components.e.value >= 1) reasons.push(REASONS.energy_match);
  if (components.c.state === 'known' && components.c.value >= 1) reasons.push(REASONS.fits_capacity);
  if (components.h.state === 'known' && components.h.value >= 0.667) reasons.push(REASONS.good_history);

  const flags: string[] = [];
  if (task.scheduled_slot_id && (ctx.inFixedBlock ?? []).includes(task.id)) flags.push(REASONS.in_fixed_block);

  const score = round(
    (Object.keys(components) as ComponentKey[]).reduce((total, key) => total + components[key].value * components[key].weight, 0),
  );

  // known counts fully, inferred half, unknown not at all — so a defaulted
  // capacity lowers confidence instead of pretending to be measured.
  const confidenceWeight = (Object.keys(components) as ComponentKey[]).reduce((total, key) => {
    const state = components[key].state;
    const factor = state === 'known' ? 1 : state === 'inferred' ? 0.5 : 0;
    return total + components[key].weight * factor;
  }, 0);
  const totalWeight = (Object.keys(components) as ComponentKey[]).reduce((t, k) => t + components[k].weight, 0);

  return {
    task_id: task.id,
    rank: 0,
    score,
    confidence: round(confidenceWeight / totalWeight),
    components,
    reasons,
    flags,
  };
}

const UNBLOCK_HINT: Record<string, string> = {
  BLOCKED: 'پیشنهاد: مانع را نام‌گذاری کن و یک قدم کوچک برای رفع آن انتخاب کن.',
  STUCK: 'پیشنهاد: وظیفه را به یک گام زیر ۱۵ دقیقه بشکن.',
};

/**
 * Ranks every eligible task. Terminal tasks are dropped, blocked ones are
 * returned separately so they can be shown as "needs unblocking" rather than
 * as something to start right now.
 */
export function rankTasks(tasks: TaskInput[], ctx: RankingContext, weights: RankingWeights): RankingResult {
  validateWeights(weights);

  const ready: ScoredTask[] = [];
  const blocked: BlockedTask[] = [];
  let excluded = 0;

  for (const task of tasks) {
    if (TERMINAL.has(task.status)) {
      excluded += 1;
      continue;
    }
    if (BLOCKED_STATUS.has(task.status)) {
      blocked.push({ task_id: task.id, status: task.status, unblock_hint: UNBLOCK_HINT[task.status] ?? '' });
      continue;
    }
    ready.push(scoreTask(task, ctx, weights));
  }

  // Index once: the comparator runs O(n log n) times, so a find() per call
  // would make ranking quadratic on large lists.
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const dueOf = (id: string): number | null => {
    const due = byId.get(id)?.due_date;
    if (!due) return null;
    const time = toDate(due).getTime();
    return Number.isNaN(time) ? null : time;
  };
  const createdOf = (id: string): number => {
    const time = toDate(byId.get(id)?.created_at ?? new Date(0)).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  ready.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const dueA = dueOf(a.task_id);
    const dueB = dueOf(b.task_id);
    if (dueA !== dueB) {
      if (dueA === null) return 1;
      if (dueB === null) return -1;
      return dueA - dueB;
    }
    const createdA = createdOf(a.task_id);
    const createdB = createdOf(b.task_id);
    if (createdA !== createdB) return createdA - createdB;
    return a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0;
  });

  ready.forEach((item, index) => {
    item.rank = index + 1;
  });

  return { ready, blocked, excluded };
}

// ---------------------------------------------------------------- replay

/**
 * Recomputes a stored item's score from its own components. A snapshot is only
 * trustworthy if this returns exactly what was written.
 */
export function replayScore(item: { components: Record<ComponentKey, Component> }): number {
  const keys: ComponentKey[] = ['p', 'd', 'i', 'e', 'h', 'c'];
  return round(keys.reduce((total, key) => total + item.components[key].value * item.components[key].weight, 0));
}

/**
 * Rebuilds the ranking order from the stored items using the documented
 * tie-break, so a snapshot's ranks can be verified after the fact.
 */
export function replayRanks(
  items: Array<{ task_id: string; score: number; due_at?: string | null; created_at?: string }>,
): string[] {
  const dueOf = (item: { due_at?: string | null }) => {
    if (!item.due_at) return null;
    const time = new Date(item.due_at).getTime();
    return Number.isNaN(time) ? null : time;
  };
  const createdOf = (item: { created_at?: string }) => {
    const time = new Date(item.created_at ?? 0).getTime();
    return Number.isNaN(time) ? 0 : time;
  };

  return [...items]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dueA = dueOf(a);
      const dueB = dueOf(b);
      if (dueA !== dueB) {
        if (dueA === null) return 1;
        if (dueB === null) return -1;
        return dueA - dueB;
      }
      const createdA = createdOf(a);
      const createdB = createdOf(b);
      if (createdA !== createdB) return createdA - createdB;
      return a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0;
    })
    .map((item) => item.task_id);
}
