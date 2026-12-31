import { adaptWeights, summarizeFeedback, ADAPTIVE_MAX_SHIFT, WEIGHT_FLOOR } from './adaptive';
import { validateWeights, WEIGHTS_V1, type RankingWeights } from './score';

/** AI-011 — feedback becomes a bounded, explainable nudge of the weights. */

const rows = (action: string, reason: string | null, count: number) =>
  Array.from({ length: count }, () => ({ action, reason }));

const sum = (weights: RankingWeights) => Object.values(weights).reduce((total, value) => total + value, 0);

describe('summarizeFeedback', () => {
  it('counts accepts, rejects and the reasons behind the rejects', () => {
    const stats = summarizeFeedback([
      { action: 'ACCEPT', reason: null },
      { action: 'REJECT', reason: 'NO_TIME' },
      { action: 'REJECT', reason: 'NO_TIME' },
      { action: 'REJECT', reason: null },
      { action: 'SNOOZE', reason: null },
    ]);
    expect(stats).toEqual({ total: 5, accepted: 1, rejected: 3, reasons: { NO_TIME: 2, UNSPECIFIED: 1 } });
  });
});

describe('adaptWeights', () => {
  it('does nothing below the signal threshold', () => {
    const result = adaptWeights(WEIGHTS_V1, summarizeFeedback(rows('REJECT', 'NO_TIME', 2)));
    expect(result.applied).toBe(false);
    expect(result.reason).toBe('not_enough_feedback');
    expect(result.weights).toEqual(WEIGHTS_V1);
  });

  it('raises capacity after repeated NO_TIME and keeps the weights valid', () => {
    const result = adaptWeights(WEIGHTS_V1, summarizeFeedback(rows('REJECT', 'NO_TIME', 4)));
    expect(result.applied).toBe(true);
    expect(result.adjustments).toEqual({ c: 0.03 });
    expect(result.weights.c).toBeGreaterThan(WEIGHTS_V1.c);
    expect(() => validateWeights(result.weights)).not.toThrow();
    expect(Math.abs(sum(result.weights) - 1)).toBeLessThan(1e-9);
  });

  it('raises both priority and importance for MISFIT, capped per component', () => {
    const result = adaptWeights(WEIGHTS_V1, summarizeFeedback(rows('REJECT', 'MISFIT', 5)));
    expect(result.adjustments).toEqual({ p: 0.03, i: 0.03 });
    expect(result.weights.p).toBeGreaterThan(WEIGHTS_V1.p);
    expect(result.weights.i).toBeGreaterThan(WEIGHTS_V1.i);
    expect(result.adjustments.p).toBeLessThanOrEqual(ADAPTIVE_MAX_SHIFT);
  });

  it('ignores a reason that is not dominant, and reasons with no component', () => {
    const mixed = summarizeFeedback([
      ...rows('REJECT', 'NO_TIME', 5),
      ...rows('REJECT', 'BLOCKED', 4),
      ...rows('REJECT', 'CONSCIOUS_CHOICE', 3),
    ]);
    const result = adaptWeights(WEIGHTS_V1, mixed);
    expect(result.adjustments).toEqual({ c: 0.03 });
  });

  it('never squeezes a weight below the floor', () => {
    const base: RankingWeights = { p: 0.3, d: 0.25, i: 0.2, e: 0.15, h: 0.05, c: 0.05 };
    const result = adaptWeights(base, summarizeFeedback(rows('REJECT', 'MISFIT', 6)));
    expect(result.weights.h).toBeGreaterThanOrEqual(WEIGHT_FLOOR - 1e-9);
    expect(() => validateWeights(result.weights)).not.toThrow();
  });

  it('says so when the feedback exists but no reason dominates', () => {
    const stats = summarizeFeedback([...rows('REJECT', 'NO_TIME', 1), ...rows('REJECT', 'LOW_ENERGY', 1), ...rows('REJECT', 'MISFIT', 1)]);
    const result = adaptWeights(WEIGHTS_V1, stats);
    expect(result.applied).toBe(false);
    expect(result.reason).toBe('no_dominant_reason');
  });
});
