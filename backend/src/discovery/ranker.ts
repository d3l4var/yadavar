/**
 * Ranker — Discovery Service §9.2.
 *
 * Pure function: no DB, no clock, no side effects. Computes a match
 * score in [0, 1] from six weighted components, and returns the reasons
 * so the UI can explain *why* a suggestion ranked high.
 *
 * The same "no invented number" rule from P2.4 applies: if a component
 * has no data (e.g. user has no check-ins yet, or patterns say
 * not_enough_history), it returns the neutral 1.0 — never a fabricated
 * value.
 */

export interface SuggestedEventForScoring {
  event_type: string;
  start_at: Date;
  price: number | null;
  discount_percent: number | null;
  distance_km?: number; // set by geofilter, optional for unit tests
}

export interface UserLabel {
  name: string;
  family: string;
}

export interface UserPatterns {
  timezone: string;
  /** 8 buckets, 3 hours each, completion counts. Empty = no history. */
  hour_buckets: number[];
  /** 7 days, completion counts. */
  day_buckets: number[];
  state?: 'enough_history' | 'not_enough_history';
}

export interface UserCheckIn {
  energy_level: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface DiscoveryWeights {
  label_match: number;
  distance: number;
  time_fit: number;
  energy_fit: number;
  price: number;
  discount: number;
}

export const DEFAULT_WEIGHTS: DiscoveryWeights = {
  label_match: 0.30,
  distance: 0.20,
  time_fit: 0.20,
  energy_fit: 0.10,
  price: 0.10,
  discount: 0.10,
};

export interface MatchScoreResult {
  score: number;
  reasons: string[];
  components: {
    label_match: number;
    distance_score: number;
    time_fit_score: number;
    energy_fit_score: number;
    price_score: number;
    discount_bonus: number;
  };
}

/**
 * Maps event_type to the label family that would match it.
 * If the user has a label in that family, label_match = 1.
 */
const EVENT_TYPE_LABEL_FAMILY: Record<string, string> = {
  CINEMA: 'SUBJECT',
  EXHIBITION: 'SUBJECT',
  CONCERT: 'SUBJECT',
  CLASS: 'SUBJECT',
  MEETING: 'CONTEXT',
  SOCIAL: 'CONTEXT',
  OTHER: 'SUBJECT',
};

export function calculateMatchScore(params: {
  event: SuggestedEventForScoring;
  userLabels: UserLabel[];
  userPatterns: UserPatterns;
  userCheckIn: UserCheckIn | null;
  maxDistanceKm: number;
  maxPrice: number;
  weights?: DiscoveryWeights;
}): MatchScoreResult {
  const w = params.weights ?? DEFAULT_WEIGHTS;
  const reasons: string[] = [];

  // 1. label_match — does the user have a label in the event's family?
  const labelFamily = EVENT_TYPE_LABEL_FAMILY[params.event.event_type] ?? 'SUBJECT';
  const hasLabel = params.userLabels.some((l) => l.family === labelFamily);
  const labelMatch = hasLabel ? 1 : 0;
  if (hasLabel) reasons.push(`label_${labelFamily.toLowerCase()}`);

  // 2. distance_score — 1 at 0km, 0 at maxDistanceKm
  const distanceScore =
    params.event.distance_km !== undefined && params.event.distance_km !== Infinity
      ? Math.max(0, 1 - params.event.distance_km / params.maxDistanceKm)
      : 1; // neutral if no distance computed
  if (distanceScore > 0.7) reasons.push('nearby');

  // 3. time_fit_score — based on user patterns (P2.4)
  const timeFitScore =
    params.userPatterns.state === 'not_enough_history' ||
    params.userPatterns.hour_buckets.length === 0
      ? 1 // neutral — no invented number
      : timeFitFromPatterns(params.event.start_at, params.userPatterns);
  if (timeFitScore > 0.6 && params.userPatterns.state === 'enough_history') {
    reasons.push('off_peak_hours');
  }

  // 4. energy_fit_score — neutral without check-in
  const energyFitScore = params.userCheckIn
    ? energyFit(params.event.event_type, params.userCheckIn.energy_level)
    : 1;

  // 5. price_score — 1 at 0 price, 0 at maxPrice
  const priceScore =
    params.event.price === null
      ? 1 // neutral — no price known
      : Math.max(0, 1 - params.event.price / Math.max(1, params.maxPrice));

  // 6. discount_bonus
  const discountBonus = params.event.discount_percent
    ? params.event.discount_percent / 100
    : 0;
  if (discountBonus > 0) reasons.push('has_discount');

  const score =
    w.label_match * labelMatch +
    w.distance * distanceScore +
    w.time_fit * timeFitScore +
    w.energy_fit * energyFitScore +
    w.price * priceScore +
    w.discount * discountBonus;

  return {
    score: Math.min(1, score),
    reasons,
    components: {
      label_match: labelMatch,
      distance_score: distanceScore,
      time_fit_score: timeFitScore,
      energy_fit_score: energyFitScore,
      price_score: priceScore,
      discount_bonus: discountBonus,
    },
  };
}

function timeFitFromPatterns(
  startAt: Date,
  patterns: UserPatterns,
): number {
  // Determine the hour bucket (0-7, 3 hours each)
  const hour = startAt.getUTCHours();
  const bucketIndex = Math.floor(hour / 3) % 8;
  const bucketCount = patterns.hour_buckets[bucketIndex] ?? 0;
  const maxCount = Math.max(...patterns.hour_buckets, 1);
  return bucketCount / maxCount;
}

function energyFit(
  eventType: string,
  userEnergy: 'LOW' | 'MEDIUM' | 'HIGH',
): number {
  // High-energy events (concert, class, meeting) need high user energy.
  // Low-energy events (cinema, exhibition) are fine with any level.
  const highEnergyTypes = ['CONCERT', 'CLASS', 'MEETING'];
  if (!highEnergyTypes.includes(eventType)) return 1; // any energy is fine
  if (userEnergy === 'HIGH') return 1;
  if (userEnergy === 'MEDIUM') return 0.5;
  return 0.2; // LOW energy — poor fit for high-energy events
}
