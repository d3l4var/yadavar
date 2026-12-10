/**
 * P2.5 — planning methods that actually shape the plan.
 *
 * `planning_methods` was written on every profile and read by nothing: a user
 * could pick MIT or Pomodoro and get exactly the same day. This module turns the
 * chosen method into a placement rule. It is pure — no database, no clock — and
 * every method is explainable: it either reorders the candidates, caps how many
 * are planned, or changes how a task occupies time. Nothing is ever squeezed.
 */

import { planRecovery, type RecoveryCandidate, type RecoveryItem, type RecoveryWindow } from './disruption';

export type MethodType = 'TIME_BLOCKING' | 'MIT' | 'POMODORO' | 'EISENHOWER' | 'ENERGY_BASED' | 'FLEXIBLE';

export interface MethodRow {
  method_type: string;
  is_enabled?: boolean | null;
  configuration?: unknown;
}

export interface MethodChoice {
  type: MethodType;
  configuration: Record<string, unknown>;
}

/**
 * A new account is created with `TIME_BLOCKING`, `MIT` and `FLEXIBLE` all
 * enabled (`auth.service.ts:74-81`), so "which one wins" has to be a stated rule
 * rather than an accident of row order.
 *
 * The neutral method comes first on purpose: choosing a method means *replacing*
 * the list (the Settings picker sends exactly one), so a user who has not chosen
 * one keeps the behaviour they already had. A specific method only applies once
 * the user has actually asked for it.
 */
export const METHOD_PRECEDENCE: MethodType[] = ['TIME_BLOCKING', 'FLEXIBLE', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED'];

export const DEFAULT_MAX_ITEMS = 5;
export const DEFAULT_MIT_ITEMS = 3;
export const DEFAULT_FOCUS_MINUTES = 25;
export const DEFAULT_BREAK_MINUTES = 5;

const isMethod = (value: string): value is MethodType => (METHOD_PRECEDENCE as string[]).includes(value);

/** The single method that applies, or null when the profile enables none. */
export function activeMethod(methods: MethodRow[] | null | undefined): MethodChoice | null {
  const enabled = (methods ?? []).filter((row) => row.is_enabled !== false && isMethod(row.method_type));
  for (const type of METHOD_PRECEDENCE) {
    const row = enabled.find((candidate) => candidate.method_type === type);
    if (row) {
      return {
        type,
        configuration: (row.configuration && typeof row.configuration === 'object' ? row.configuration : {}) as Record<string, unknown>,
      };
    }
  }
  return null;
}

const positiveInt = (value: unknown, fallback: number, min = 1, max = 240): number => {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

export interface ShapeCandidate extends RecoveryCandidate {
  /** Eisenhower needs urgency and importance; both already exist on the task. */
  due_at?: Date | string | null;
  priority?: string | null;
  importance?: string | null;
}

export interface ShapeInput {
  candidates: ShapeCandidate[];
  windows: RecoveryWindow[];
  method: MethodChoice | null;
  now: Date;
  /** Local hours (from `GET /planning/patterns`) when this user finishes work. */
  peak_hours?: { from: number; to: number } | null;
  /** ms to add to a UTC instant to read this user's wall clock. */
  timezone_offset_ms?: number;
}

export interface ShapeResult {
  items: RecoveryItem[];
  /** Why a candidate was left out — the UI can say it instead of hiding it. */
  skipped: Array<{ task_id: string; reason: 'not_mit' | 'no_room' | 'blocked' }>;
  method: { type: MethodType; configuration: Record<string, unknown>; applied: boolean } | null;
}

const URGENT_HOURS = 48;
const IMPORTANT = new Set(['HIGH', 'URGENT', 'CRITICAL']);

/** Eisenhower quadrant: 0 = urgent+important … 3 = neither. */
export function quadrant(candidate: ShapeCandidate, now: Date): 0 | 1 | 2 | 3 {
  const due = candidate.due_at ? new Date(candidate.due_at) : null;
  const urgent = !!due && !Number.isNaN(due.getTime()) && due.getTime() <= now.getTime() + URGENT_HOURS * 3_600_000;
  const important = [candidate.priority, candidate.importance]
    .filter((value): value is string => typeof value === 'string')
    .some((value) => IMPORTANT.has(value.toUpperCase()));
  if (urgent && important) return 0;
  if (important) return 1;
  if (urgent) return 2;
  return 3;
}

const toMs = (value: Date | string): number => (value instanceof Date ? value.getTime() : new Date(value).getTime());

/**
 * Pomodoro: a task becomes `ceil(D / focus)` focus slices separated by breaks.
 * All slices must land in one window — splitting a pomodoro across two windows
 * is not a pomodoro, it is two shorter tasks with a gap in the middle.
 */
function planPomodoro(input: {
  candidates: ShapeCandidate[];
  windows: RecoveryWindow[];
  focus: number;
  rest: number;
  maxItems: number;
  defaultMinutes: number;
}): { items: RecoveryItem[]; skipped: ShapeResult['skipped'] } {
  const windows = input.windows
    .map((window) => ({ start: toMs(window.start), end: toMs(window.end) }))
    .filter((window) => window.end > window.start)
    .sort((a, b) => a.start - b.start);

  const items: RecoveryItem[] = [];
  const skipped: ShapeResult['skipped'] = [];
  for (const candidate of input.candidates) {
    if (items.length >= input.maxItems) {
      skipped.push({ task_id: candidate.id, reason: 'no_room' });
      continue;
    }
    const duration = Math.max(5, candidate.estimated_duration_minutes ?? input.defaultMinutes);
    const slices = Math.max(1, Math.ceil(duration / input.focus));
    const occupied = duration + (slices - 1) * input.rest;
    const occupiedMs = occupied * 60_000;

    const window = windows.find((candidateWindow) => candidateWindow.end - candidateWindow.start >= occupiedMs);
    if (!window) {
      skipped.push({ task_id: candidate.id, reason: 'no_room' });
      continue;
    }
    items.push({
      task_id: candidate.id,
      start_at: new Date(window.start).toISOString(),
      // The span includes the breaks: that is the time the task really occupies.
      end_at: new Date(window.start + occupiedMs).toISOString(),
      reason: 'recovery_fit',
      confidence: 0.6,
    });
    window.start += occupiedMs;
  }
  return { items, skipped };
}

/** Energy-based: spend the hours this user actually finishes work in first. */
function peakFirst(windows: RecoveryWindow[], peak: { from: number; to: number } | null | undefined, timezoneOffsetMs: number) {
  if (!peak) return windows;
  const score = (window: RecoveryWindow) => {
    // Local hour of the window start, in the user's zone.
    const local = new Date(toMs(window.start) + timezoneOffsetMs);
    const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
    return hour >= peak.from && hour < peak.to ? 0 : 1;
  };
  return [...windows].sort((a, b) => score(a) - score(b));
}

/**
 * Apply the active method. With no method (or an unknown one) this is exactly
 * the previous behaviour, so a profile without methods does not change.
 */
export function shapePlan(input: ShapeInput): ShapeResult {
  const method = input.method;
  const configuration = method?.configuration ?? {};
  const maxItems = positiveInt(configuration.max_items, method?.type === 'MIT' ? DEFAULT_MIT_ITEMS : DEFAULT_MAX_ITEMS, 1, 50);

  if (!method) {
    return { items: planRecovery({ candidates: input.candidates, windows: input.windows, max_items: maxItems }), skipped: [], method: null };
  }

  let candidates = [...input.candidates];
  let windows = input.windows;
  let skipped: ShapeResult['skipped'] = [];

  switch (method.type) {
    case 'MIT': {
      const kept = candidates.slice(0, maxItems);
      skipped = candidates.slice(maxItems).map((candidate) => ({ task_id: candidate.id, reason: 'not_mit' as const }));
      candidates = kept;
      break;
    }
    case 'EISENHOWER': {
      // Stable within a quadrant: the ranking score still breaks ties.
      candidates = candidates
        .map((candidate, index) => ({ candidate, index, quad: quadrant(candidate, input.now) }))
        .sort((a, b) => a.quad - b.quad || a.index - b.index)
        .map((entry) => entry.candidate);
      break;
    }
    case 'ENERGY_BASED': {
      // The offset comes from the caller's local parts; without a learned
      // pattern the window order is untouched.
      windows = peakFirst(windows, input.peak_hours, input.timezone_offset_ms ?? 0);
      break;
    }
    case 'POMODORO': {
      const planned = planPomodoro({
        candidates,
        windows,
        focus: positiveInt(configuration.focus_minutes, DEFAULT_FOCUS_MINUTES, 5, 120),
        rest: positiveInt(configuration.break_minutes, DEFAULT_BREAK_MINUTES, 0, 60),
        maxItems,
        defaultMinutes: 30,
      });
      return {
        items: planned.items,
        skipped: planned.skipped,
        method: { type: method.type, configuration, applied: true },
      };
    }
    case 'FLEXIBLE':
    case 'TIME_BLOCKING':
    default:
      break;
  }

  const items = planRecovery({
    candidates,
    windows,
    max_items: maxItems,
    // Energy-based reordered the windows on purpose; sorting them back would
    // throw that away.
    ordered: method.type === 'ENERGY_BASED',
  });
  const planned = new Set(items.map((item) => item.task_id));
  skipped = [
    ...skipped,
    ...candidates
      .filter((candidate) => !planned.has(candidate.id))
      .map((candidate) => ({ task_id: candidate.id, reason: 'no_room' as const })),
  ];
  return { items, skipped, method: { type: method.type, configuration, applied: true } };
}
