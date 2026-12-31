/**
 * AI-011 — the planning feedback loop.
 *
 * Feedback used to be written and never read: a user could reject the same
 * suggestion every day and the ranking never noticed. This turns recent
 * feedback into a bounded, explainable nudge of the six weights — it never
 * replaces the operator's version (the stored row stays the source of truth),
 * it only shifts it for one user, and only when the signal is strong enough to
 * mean something. Pure: the service loads the rows, this decides the shift.
 */

import type { ComponentKey, RankingWeights } from './score';

export const ADAPTIVE_WINDOW_DAYS = 30;
/** Below this many rejections there is no pattern, only a bad day. */
export const ADAPTIVE_MIN_SIGNALS = 3;
/** How much one dominant reason moves its component. */
export const ADAPTIVE_STEP = 0.03;
/** A single component never moves further than this. */
export const ADAPTIVE_MAX_SHIFT = 0.09;
/** No weight is ever squeezed below this. */
export const WEIGHT_FLOOR = 0.05;
/** A reason has to be at least this share of the rejections to count. */
export const ADAPTIVE_DOMINANCE = 0.4;

export interface FeedbackStats {
  total: number;
  accepted: number;
  rejected: number;
  reasons: Record<string, number>;
}

export interface AdaptiveResult {
  weights: RankingWeights;
  applied: boolean;
  adjustments: Partial<Record<ComponentKey, number>>;
  based_on: FeedbackStats;
  reason: 'feedback_adapted' | 'not_enough_feedback' | 'no_dominant_reason';
}

/**
 * Which component a rejection reason speaks to:
 *   NO_TIME          → c (capacity / time fit)
 *   LOW_ENERGY       → e (energy fit)
 *   MISFIT           → p and i (priority and importance were not what the user meant)
 *   PRIORITY_CHANGED → p
 * BLOCKED and CONSCIOUS_CHOICE are deliberately absent: one is a state of the
 * task, the other is the user saying the ranking was right.
 */
const REASON_TARGETS: Record<string, ComponentKey[]> = {
  NO_TIME: ['c'],
  LOW_ENERGY: ['e'],
  MISFIT: ['p', 'i'],
  PRIORITY_CHANGED: ['p'],
};

const KEYS: ComponentKey[] = ['p', 'd', 'i', 'e', 'h', 'c'];

export function summarizeFeedback(rows: Array<{ action: string; reason?: string | null }>): FeedbackStats {
  const stats: FeedbackStats = { total: rows.length, accepted: 0, rejected: 0, reasons: {} };
  for (const row of rows) {
    if (row.action === 'ACCEPT') stats.accepted += 1;
    if (row.action === 'REJECT') {
      stats.rejected += 1;
      const key = row.reason ?? 'UNSPECIFIED';
      stats.reasons[key] = (stats.reasons[key] ?? 0) + 1;
    }
  }
  return stats;
}

export function adaptWeights(base: RankingWeights, stats: FeedbackStats): AdaptiveResult {
  const none = (reason: AdaptiveResult['reason']): AdaptiveResult => ({
    weights: base,
    applied: false,
    adjustments: {},
    based_on: stats,
    reason,
  });

  if (stats.rejected < ADAPTIVE_MIN_SIGNALS) return none('not_enough_feedback');

  const adjustments: Partial<Record<ComponentKey, number>> = {};
  for (const [key, count] of Object.entries(stats.reasons)) {
    const targets = REASON_TARGETS[key];
    if (!targets) continue;
    if (count < ADAPTIVE_MIN_SIGNALS) continue;
    if (count < stats.rejected * ADAPTIVE_DOMINANCE) continue;
    for (const target of targets) {
      adjustments[target] = Math.min(ADAPTIVE_MAX_SHIFT, (adjustments[target] ?? 0) + ADAPTIVE_STEP);
    }
  }

  const totalShift = KEYS.reduce((sum, key) => sum + (adjustments[key] ?? 0), 0);
  if (totalShift <= 0) return none('no_dominant_reason');

  // The shift is taken from the weights that are not being raised, in
  // proportion to their size, so the shape of the rest stays intact.
  const donors = KEYS.filter((key) => !adjustments[key]);
  const donorTotal = donors.reduce((sum, key) => sum + base[key], 0);
  const next = { ...base };
  for (const key of KEYS) next[key] = base[key] + (adjustments[key] ?? 0);
  for (const key of donors) {
    next[key] = Math.max(WEIGHT_FLOOR, next[key] - (totalShift * base[key]) / donorTotal);
  }

  // Renormalise, keep the floor, and let the largest weight close the sum so
  // validateWeights (1e-9) holds without rounding drift.
  const sum = KEYS.reduce((total, key) => total + next[key], 0);
  for (const key of KEYS) next[key] = Math.max(WEIGHT_FLOOR, next[key] / sum);
  const largest = KEYS.reduce((best, key) => (next[key] > next[best] ? key : best), KEYS[0]);
  next[largest] = 1 - KEYS.filter((key) => key !== largest).reduce((total, key) => total + next[key], 0);

  return { weights: next, applied: true, adjustments, based_on: stats, reason: 'feedback_adapted' };
}
