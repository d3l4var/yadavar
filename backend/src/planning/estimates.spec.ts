import { applyEstimate, estimateModel, MINIMUM_SAMPLES, type EstimateSample } from './estimates';

/** Deterministic tests for the learned time-estimation model. */

const sample = (estimated: number, actual: number): EstimateSample => ({
  estimated_duration_minutes: estimated,
  actual_duration_minutes: actual,
});

describe('estimateModel', () => {
  it('says so when there is not enough history instead of guessing', () => {
    const model = estimateModel([sample(30, 60), sample(30, 60)]);
    expect(model.state).toBe('not_enough_history');
    expect(model.multiplier).toBe(1);
    expect(model.samples).toBe(2);
    expect(model.minimum_samples).toBe(MINIMUM_SAMPLES);
    // the observed median is still reported, it just does not get applied
    expect(model.median_ratio).toBe(2);
  });

  it('learns from the median ratio, not from a single outlier', () => {
    const model = estimateModel([
      sample(30, 30),
      sample(30, 45),
      sample(30, 45),
      sample(30, 45),
      sample(30, 600),
    ]);
    expect(model.state).toBe('learned');
    expect(model.median_ratio).toBe(1.5);
    expect(model.multiplier).toBe(1.5);
    expect(model.clamped).toBe(false);
  });

  it('clamps an extreme multiplier instead of planning on it', () => {
    const model = estimateModel([
      sample(10, 100),
      sample(10, 100),
      sample(10, 100),
      sample(10, 100),
      sample(10, 100),
    ]);
    expect(model.median_ratio).toBe(10);
    expect(model.multiplier).toBe(2);
    expect(model.clamped).toBe(true);
  });

  it('clamps from below too', () => {
    const model = estimateModel([sample(60, 6), sample(60, 6), sample(60, 6), sample(60, 6), sample(60, 6)]);
    expect(model.multiplier).toBe(0.5);
    expect(model.clamped).toBe(true);
  });

  it('ignores rows without both numbers', () => {
    const model = estimateModel([
      { estimated_duration_minutes: 30, actual_duration_minutes: null },
      { estimated_duration_minutes: null, actual_duration_minutes: 30 },
      { estimated_duration_minutes: 0, actual_duration_minutes: 30 },
      { estimated_duration_minutes: 30, actual_duration_minutes: 0 },
      sample(30, 30),
    ]);
    expect(model.samples).toBe(1);
    expect(model.state).toBe('not_enough_history');
  });

  it('reports no median at all when nothing is usable', () => {
    const model = estimateModel([]);
    expect(model).toMatchObject({ state: 'not_enough_history', samples: 0, median_ratio: null, multiplier: 1 });
  });
});

describe('applyEstimate', () => {
  const learned = estimateModel([sample(30, 45), sample(30, 45), sample(30, 45), sample(30, 45), sample(30, 45)]);

  it('scales a known estimate by the learned multiplier', () => {
    expect(applyEstimate(40, learned)).toBe(60);
  });

  it('never invents a duration for an unknown estimate', () => {
    expect(applyEstimate(null, learned)).toBeNull();
    expect(applyEstimate(undefined, learned)).toBeNull();
    expect(applyEstimate(0, learned)).toBeNull();
  });

  it('never returns less than a minute', () => {
    expect(applyEstimate(1, learned)).toBe(2);
    expect(applyEstimate(1, { ...learned, multiplier: 0.5 })).toBe(1);
  });
});
