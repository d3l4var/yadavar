/**
 * A fixed local midday in Tehran, `daysAhead` days from now.
 *
 * Playwright runs with `timezoneId: 'Asia/Tehran'`, and the calendar day view
 * renders 06:00–23:00 only. A fixture anchored at `Date.now() + daysAhead*24h`
 * therefore lands outside the rendered window whenever the suite runs late in
 * the Tehran evening or after midnight — the chip never draws and the test times
 * out with no hint why. Anchoring at 10:00 local keeps every day-relative
 * fixture inside the visible day, whatever hour CI runs.
 *
 * Iran has had no DST since 2022, so +03:30 is a constant offset.
 */
export function tehranMidday(daysAhead: number, now: Date = new Date()): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(
    new Date(now.getTime() + daysAhead * 86_400_000),
  );
  return new Date(`${day}T10:00:00+03:30`);
}
