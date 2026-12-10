import {
  calculateMatchScore,
  DEFAULT_WEIGHTS,
  type SuggestedEventForScoring,
  type UserLabel,
  type UserPatterns,
  type UserCheckIn,
} from './ranker';

describe('ranker', () => {
  const baseEvent: SuggestedEventForScoring = {
    event_type: 'CINEMA',
    start_at: new Date('2026-12-15T17:00:00Z'), // 20:30 Tehran
    price: 250000,
    discount_percent: 20,
    distance_km: 1.5,
  };

  const baseLabels: UserLabel[] = [
    { name: 'سینما', family: 'SUBJECT' },
  ];

  const basePatterns: UserPatterns = {
    timezone: 'Asia/Tehran',
    // 20:30 local falls in 18:00-21:00, which is bucket 6 (floor(20/3) = 6).
    hour_buckets: [0, 0, 0, 0, 0, 0, 10, 0],
    day_buckets: [0, 0, 0, 0, 5, 0, 0],
    state: 'enough_history',
  };

  const baseCheckIn: UserCheckIn = {
    energy_level: 'HIGH',
  };

  const baseParams = {
    event: baseEvent,
    userLabels: baseLabels,
    userPatterns: basePatterns,
    userCheckIn: baseCheckIn,
    maxDistanceKm: 5,
    maxPrice: 500000,
  };

  describe('calculateMatchScore', () => {
    it('returns a score in [0, 1]', () => {
      const result = calculateMatchScore(baseParams);
      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.score).toBeLessThanOrEqual(1);
    });

    it('returns all six components', () => {
      const result = calculateMatchScore(baseParams);
      expect(result.components).toHaveProperty('label_match');
      expect(result.components).toHaveProperty('distance_score');
      expect(result.components).toHaveProperty('time_fit_score');
      expect(result.components).toHaveProperty('energy_fit_score');
      expect(result.components).toHaveProperty('price_score');
      expect(result.components).toHaveProperty('discount_bonus');
    });

    // --- label_match ---
    it('gives label_match=1 when user has a SUBJECT label for CINEMA', () => {
      const result = calculateMatchScore(baseParams);
      expect(result.components.label_match).toBe(1);
      expect(result.reasons).toContain('label_subject');
    });

    it('gives label_match=0 when user has no matching label', () => {
      const result = calculateMatchScore({
        ...baseParams,
        userLabels: [{ name: 'کار', family: 'CONTEXT' }],
      });
      expect(result.components.label_match).toBe(0);
      expect(result.reasons).not.toContain('label_subject');
    });

    it('maps MEETING to CONTEXT family', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, event_type: 'MEETING' },
        userLabels: [{ name: 'کار', family: 'CONTEXT' }],
      });
      expect(result.components.label_match).toBe(1);
      expect(result.reasons).toContain('label_context');
    });

    // --- distance_score ---
    it('gives distance_score=1 at 0km', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, distance_km: 0 },
      });
      expect(result.components.distance_score).toBe(1);
    });

    it('gives distance_score=0 at maxDistanceKm', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, distance_km: 5 },
        maxDistanceKm: 5,
      });
      expect(result.components.distance_score).toBe(0);
    });

    it('gives distance_score=0.5 at half maxDistanceKm', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, distance_km: 2.5 },
        maxDistanceKm: 5,
      });
      expect(result.components.distance_score).toBeCloseTo(0.5, 5);
    });

    it('gives distance_score=1 (neutral) when distance_km is undefined', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, distance_km: undefined },
      });
      expect(result.components.distance_score).toBe(1);
    });

    it('adds "nearby" reason when distance_score > 0.7', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, distance_km: 1 }, // 1 - 1/5 = 0.8
        maxDistanceKm: 5,
      });
      expect(result.reasons).toContain('nearby');
    });

    // --- time_fit_score ---
    it('gives time_fit_score=1 (neutral) when patterns are not_enough_history', () => {
      const result = calculateMatchScore({
        ...baseParams,
        userPatterns: { ...basePatterns, state: 'not_enough_history' },
      });
      expect(result.components.time_fit_score).toBe(1);
    });

    it('gives time_fit_score=1 (neutral) when hour_buckets is empty', () => {
      const result = calculateMatchScore({
        ...baseParams,
        userPatterns: { ...basePatterns, hour_buckets: [] },
      });
      expect(result.components.time_fit_score).toBe(1);
    });

    it('uses the user timezone for hour bucket (BUG 9 regression)', () => {
      // Event at 17:00 UTC = 20:30 Tehran (UTC+3:30) → bucket 6 (18:00-21:00),
      // which is where the fixture puts its 10 completions: 10/10 = 1.
      const result = calculateMatchScore(baseParams);
      expect(result.components.time_fit_score).toBe(1);
    });

    it('uses UTC as fallback for invalid timezone', () => {
      const result = calculateMatchScore({
        ...baseParams,
        userPatterns: { ...basePatterns, timezone: 'Invalid/Zone' },
      });
      // 17:00 UTC → bucket 5 (15:00-18:00) → count 0 → 0/max = 0
      expect(result.components.time_fit_score).toBe(0);
    });

    it('adds "off_peak_hours" reason when time_fit > 0.6 with enough_history', () => {
      const result = calculateMatchScore(baseParams);
      expect(result.reasons).toContain('off_peak_hours');
    });

    // --- energy_fit_score ---
    it('gives energy_fit_score=1 (neutral) when no check-in', () => {
      const result = calculateMatchScore({
        ...baseParams,
        userCheckIn: null,
      });
      expect(result.components.energy_fit_score).toBe(1);
    });

    it('gives energy_fit=1 for CINEMA with any energy level (low-energy event)', () => {
      for (const energy of ['LOW', 'MEDIUM', 'HIGH'] as const) {
        const result = calculateMatchScore({
          ...baseParams,
          userCheckIn: { energy_level: energy },
        });
        expect(result.components.energy_fit_score).toBe(1);
      }
    });

    it('gives energy_fit=1 for CONCERT with HIGH energy', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, event_type: 'CONCERT' },
        userCheckIn: { energy_level: 'HIGH' },
      });
      expect(result.components.energy_fit_score).toBe(1);
    });

    it('gives energy_fit=0.5 for CONCERT with MEDIUM energy', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, event_type: 'CONCERT' },
        userCheckIn: { energy_level: 'MEDIUM' },
      });
      expect(result.components.energy_fit_score).toBe(0.5);
    });

    it('gives energy_fit=0.2 for CONCERT with LOW energy', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, event_type: 'CONCERT' },
        userCheckIn: { energy_level: 'LOW' },
      });
      expect(result.components.energy_fit_score).toBe(0.2);
    });

    // --- price_score ---
    it('gives price_score=1 (neutral) when price is null', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, price: null },
      });
      expect(result.components.price_score).toBe(1);
    });

    it('gives price_score=0 at maxPrice', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, price: 500000 },
        maxPrice: 500000,
      });
      expect(result.components.price_score).toBe(0);
    });

    it('gives price_score=0.5 at half maxPrice', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, price: 250000 },
        maxPrice: 500000,
      });
      expect(result.components.price_score).toBeCloseTo(0.5, 5);
    });

    // --- discount_bonus ---
    it('gives discount_bonus=0 when no discount', () => {
      const result = calculateMatchScore({
        ...baseParams,
        event: { ...baseEvent, discount_percent: null },
      });
      expect(result.components.discount_bonus).toBe(0);
      expect(result.reasons).not.toContain('has_discount');
    });

    it('gives discount_bonus=0.2 for 20% discount', () => {
      const result = calculateMatchScore(baseParams);
      expect(result.components.discount_bonus).toBe(0.2);
      expect(result.reasons).toContain('has_discount');
    });

    // --- full score ---
    it('computes the correct weighted sum', () => {
      const result = calculateMatchScore(baseParams);
      const c = result.components;
      const w = DEFAULT_WEIGHTS;
      const expected =
        w.label_match * c.label_match +
        w.distance * c.distance_score +
        w.time_fit * c.time_fit_score +
        w.energy_fit * c.energy_fit_score +
        w.price * c.price_score +
        w.discount * c.discount_bonus;
      expect(result.score).toBeCloseTo(Math.min(1, expected), 10);
    });

    it('caps the score at 1.0', () => {
      // All components at max → score would exceed 1 without the cap
      const result = calculateMatchScore({
        ...baseParams,
        event: {
          ...baseEvent,
          event_type: 'CINEMA',
          distance_km: 0,
          price: 0,
          discount_percent: 100,
        },
        maxDistanceKm: 5,
        maxPrice: 500000,
      });
      expect(result.score).toBeLessThanOrEqual(1);
    });

    // --- custom weights ---
    it('respects custom weights', () => {
      const result = calculateMatchScore({
        ...baseParams,
        weights: {
          label_match: 1.0,
          distance: 0,
          time_fit: 0,
          energy_fit: 0,
          price: 0,
          discount: 0,
        },
      });
      // With label_match weight=1 and all others 0, score = label_match
      expect(result.score).toBe(result.components.label_match);
    });
  });
});
