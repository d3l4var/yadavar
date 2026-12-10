/**
 * P2.4 — the time estimation model.
 *
 * `estimated_duration_minutes` was the only duration the engine ever saw, and it
 * was never compared with what actually happened: a user who always takes twice
 * their estimate kept getting a plan built on the estimate. This module learns a
 * single, explainable multiplier from completed work — no per-task model, no
 * black box, and an explicit "not enough history" state instead of a guess.
 *
 * Pure: no database, no clock. The service feeds it rows.
 */

export type EstimateState = 'learned' | 'not_enough_history';

export interface EstimateSample {
  estimated_duration_minutes?: number | null;
  actual_duration_minutes?: number | null;
}

export interface EstimateModel {
  /** What to multiply an estimate by. 1 when nothing is known. */
  multiplier: number;
  /** Samples that carried both numbers. */
  samples: number;
  /** Median of actual/estimated before clamping. */
  median_ratio: number | null;
  /** True when the raw median fell outside the allowed range. */
  clamped: boolean;
  state: EstimateState;
  /** Samples needed before the model is allowed to speak. */
  minimum_samples: number;
}

export const MINIMUM_SAMPLES = 5;
export const MIN_MULTIPLIER = 0.5;
export const MAX_MULTIPLIER = 2;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const usable = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * Learn from what happened. Ratios are taken per task, so one very long task
 * cannot outweigh ten short ones the way a ratio-of-sums would.
 */
export function estimateModel(
  samples: EstimateSample[],
  options: { minimum_samples?: number; min?: number; max?: number } = {},
): EstimateModel {
  const minimumSamples = options.minimum_samples ?? MINIMUM_SAMPLES;
  const min = options.min ?? MIN_MULTIPLIER;
  const max = options.max ?? MAX_MULTIPLIER;

  const ratios = samples
    .filter((sample) => usable(sample.estimated_duration_minutes) && usable(sample.actual_duration_minutes))
    .map((sample) => (sample.actual_duration_minutes as number) / (sample.estimated_duration_minutes as number))
    .filter((ratio) => Number.isFinite(ratio) && ratio > 0);

  if (ratios.length < minimumSamples) {
    return {
      multiplier: 1,
      samples: ratios.length,
      median_ratio: ratios.length ? Number(median(ratios).toFixed(3)) : null,
      clamped: false,
      state: 'not_enough_history',
      minimum_samples: minimumSamples,
    };
  }

  const raw = median(ratios);
  const multiplier = Math.min(max, Math.max(min, raw));
  return {
    multiplier: Number(multiplier.toFixed(3)),
    samples: ratios.length,
    median_ratio: Number(raw.toFixed(3)),
    clamped: multiplier !== raw,
    state: 'learned',
    minimum_samples: minimumSamples,
  };
}

/** The estimate to plan with. Unknown stays unknown — never invented. */
export function applyEstimate(minutes: number | null | undefined, model: EstimateModel): number | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null;
  return Math.max(1, Math.round(minutes * model.multiplier));
}
