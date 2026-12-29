import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * The month grid's «today» ring must follow the *calendar's* timezone, not the
 * browser's day. This spec pins the boundary: the browser lives in Los Angeles
 * while the calendar lives in Tehran, and the clock sits on a moment where the
 * two disagree about which day it is (Tehran has already rolled over, Los
 * Angeles and UTC have not). The ring must land on Tehran's today.
 */
test.use({ timezoneId: 'America/Los_Angeles' });

const API = `${process.env.BASE_URL ?? 'http://127.0.0.1'}/api/v1`;

// 2026-06-01T20:30Z = 13:30 in Los Angeles (June 1) = 01:00 next day in Tehran
// (June 2). Half an hour past Tehran's midnight: close enough to the boundary
// to catch any UTC-based day key, far enough that rounding cannot save it.
const BOUNDARY_NOW = '2026-06-01T20:30:00Z';
const TEHRAN_TODAY = '2026-06-02';
const LOS_ANGELES_TODAY = '2026-06-01';

test('the month today ring follows the calendar timezone across a timezone boundary', async ({ page, request }) => {
  const session = await registerAccount(request, {
    api: API,
    prefix: 'e2e-tz-today',
    password: 'E2ePassword123!',
    timezone: 'Asia/Tehran',
    displayName: 'TZ Boundary E2E',
  });
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, session);
  const auth = { authorization: `Bearer ${session.token}` };

  const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth })).json();
  const calendarId = calendars.data[0]?.id as string;
  expect(calendars.data[0]?.timezone).toBe('Asia/Tehran');

  // An entry on Tehran's today only: if the ring followed the browser day it
  // would sit on June 1, where nothing is scheduled.
  const created = await request.post(`${API}/calendar/entries`, {
    headers: auth,
    data: {
      calendar_id: calendarId,
      entry_type: 'FIXED_COMMITMENT',
      title: 'جلسهٔ مرز منطقهٔ زمانی',
      start_at: '2026-06-02T09:00:00+03:30',
      end_at: '2026-06-02T10:00:00+03:30',
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  // Freeze the page on the boundary instant before the app boots, so «today»
  // inside the SPA is exactly the disputed moment.
  await page.clock.install({ time: new Date(BOUNDARY_NOW) });
  await page.goto('/calendar');
  await page.getByTestId('cal-view-month').click();

  const tehranCell = page.locator(`button[aria-label*="${TEHRAN_TODAY}"]`);
  await expect(tehranCell).toBeVisible();
  // The ring belongs to Tehran's today — the day the entry lives on.
  await expect(tehranCell).toHaveClass(/border-primary-500/);
  // Compact month cells intentionally show the time range, not the entry title.
  // This also proves that the range is formatted in the calendar timezone.
  await expect(tehranCell).toContainText('09:00–10:00');

  // The browser's own day must NOT carry the ring: with the old UTC key the
  // marker landed here and Tehran's today went unmarked.
  const laCell = page.locator(`button[aria-label*="${LOS_ANGELES_TODAY}"]`);
  await expect(laCell).toBeVisible();
  await expect(laCell).not.toHaveClass(/border-primary-500/);
});
