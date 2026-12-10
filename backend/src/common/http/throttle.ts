/**
 * Rate limits are per client IP (API Specification §17). The Playwright suite
 * drives every journey from one address in under a minute, so it trips the
 * planning ceiling (30/min) on a fast machine and the disruption card silently
 * disappears — a false failure that says nothing about the product.
 *
 * `THROTTLE_SCALE` multiplies every limit and is set **only** in the web-e2e CI
 * job. Production never sets it, so the documented limits are unchanged there.
 */
export const throttleScale = (): number => {
  const raw = Number(process.env.THROTTLE_SCALE ?? 1);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
};

export const scaled = (limit: number): number => Math.max(1, Math.round(limit * throttleScale()));
