import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Events board — grouped by time, filterable, all-day aware.
 *
 * Five events are seeded through the API (today, tomorrow, this week, a past
 * one and a cancelled one) so every group, stat and filter has something real
 * to act on. Dates are computed in Tehran wall time (UTC+03:30, no DST).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eEvents12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}
const auth = (session: Session) => ({ authorization: `Bearer ${session.token}`, 'content-type': 'application/json' });

const tehranDay = (offsetDays: number): string =>
  new Date(Date.now() + 3.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

const at = (offsetDays: number, hour: number, minutes = 0): string =>
  `${tehranDay(offsetDays)}T${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00+03:30`;

test.describe('events board', () => {
  test.describe.configure({ timeout: 90_000 });
  const stamp = Date.now();
  const title = {
    today: `رویداد امروز ${stamp}`,
    tomorrow: `رویداد فردا ${stamp}`,
    week: `رویداد هفته ${stamp}`,
    past: `رویداد گذشته ${stamp}`,
    canceled: `رویداد لغوشده ${stamp}`,
  };
  let session: Session;
  const ids: Record<string, string> = {};

  async function makeEvent(
    request: import('@playwright/test').APIRequestContext,
    name: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const res = await request.post(`${API}/events`, {
      headers: auth(session),
      data: { title: name, origin: 'PERSONAL', ...body },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data.id as string;
  }

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-events',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Events E2E',
    });

    ids.today = await makeEvent(request, title.today, {
      event_type: 'MEETING',
      commitment_status: 'TENTATIVE',
      start_at: at(0, 10),
      end_at: at(0, 11, 30),
      location: 'اتاق الف',
      description: 'یادداشت رویداد امروز',
    });
    ids.tomorrow = await makeEvent(request, title.tomorrow, {
      event_type: 'CLASS',
      commitment_status: 'CONFIRMED',
      start_at: at(1, 9),
      end_at: at(1, 10),
    });
    ids.week = await makeEvent(request, title.week, {
      event_type: 'APPOINTMENT',
      commitment_status: 'CONFIRMED',
      start_at: at(3, 12),
      end_at: at(3, 13),
      all_day: true,
    });
    ids.past = await makeEvent(request, title.past, {
      event_type: 'SOCIAL',
      commitment_status: 'TENTATIVE',
      start_at: at(-2, 18),
      end_at: at(-2, 19),
    });
    ids.canceled = await makeEvent(request, title.canceled, {
      event_type: 'MEETING',
      commitment_status: 'CONFIRMED',
      start_at: at(0, 15),
      end_at: at(0, 16),
    });
    const canceled = await request.post(`${API}/events/${ids.canceled}/cancel`, { headers: auth(session), data: {} });
    expect(canceled.ok()).toBeTruthy();
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('groups events by time, shows stats, duration, location and muted cancelled rows', async ({ page }) => {
    await signIn(page);
    await page.goto('/events');

    await expect(page.getByTestId('events-stats')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('events-board')).toBeVisible();

    // Today holds both the meeting and the cancelled one; tomorrow and the week follow.
    const today = page.getByTestId('event-group-today');
    await expect(today).toBeVisible();
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText(title.today);
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('اتاق الف');
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('یادداشت رویداد امروز');
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('ساعت');
    await expect(page.getByTestId('event-group-tomorrow')).toContainText(title.tomorrow);
    await expect(page.getByTestId('event-group-thisWeek')).toContainText(title.week);
    await expect(page.getByTestId('event-group-thisWeek')).toContainText('تمام روز');
    await expect(page.getByTestId('event-group-past')).toContainText(title.past);

    // A cancelled event is struck through and offers no actions on the card.
    const canceledCard = today.getByTestId(`event-card-${ids.canceled}`);
    await expect(canceledCard).toContainText(title.canceled);
    await expect(canceledCard.locator('.line-through')).toBeVisible();
    await expect(canceledCard.getByTestId(`event-confirm-${ids.canceled}`)).toHaveCount(0);
    await expect(canceledCard.getByTestId(`event-cancel-${ids.canceled}`)).toHaveCount(0);

    // An active tentative event keeps its actions.
    await expect(today.getByTestId(`event-confirm-${ids.today}`)).toBeVisible();
  });

  test('search, type, commitment, scope and status narrow the board; empty result offers a reset', async ({ page }) => {
    await signIn(page);
    await page.goto('/events');
    await expect(page.getByTestId('events-board')).toBeVisible({ timeout: 20_000 });

    // Search over title/location/description.
    await page.getByTestId('events-search').fill(title.tomorrow);
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);
    await expect(page.getByTestId('event-group-past')).toHaveCount(0);
    await page.getByTestId('events-search').fill('اتاق الف');
    await expect(page.getByTestId('event-group-today')).toBeVisible();
    await expect(page.getByTestId('event-group-tomorrow')).toHaveCount(0);
    await page.getByTestId('events-search').fill('');

    // Type filter.
    await page.getByTestId('events-filter-type').selectOption('CLASS');
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);

    // Commitment filter combined with type reset. The cancelled event is a
    // confirmed commitment, so today keeps that card and loses the tentative one.
    await page.getByTestId('events-filter-type').selectOption('');
    await page.getByTestId('events-filter-commitment').selectOption('CONFIRMED');
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId(`event-card-${ids.today}`)).toHaveCount(0);
    await expect(page.getByTestId(`event-card-${ids.canceled}`)).toBeVisible();
    await page.getByTestId('events-filter-commitment').selectOption('');

    // Scope: upcoming hides the past group; past shows only it.
    await page.getByTestId('events-scope-upcoming').click();
    await expect(page.getByTestId('event-group-past')).toHaveCount(0);
    await expect(page.getByTestId('event-group-today')).toBeVisible();
    await page.getByTestId('events-scope-past').click();
    await expect(page.getByTestId('event-group-past')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);
    await page.getByTestId('events-scope-all').click();

    // Status filter goes to the API and the empty state offers to clear filters.
    await page.getByTestId('events-filter-status').selectOption('CANCELED');
    await expect(page.getByTestId('event-group-today')).toContainText(title.canceled);
    await expect(page.getByTestId(`event-card-${ids.today}`)).toHaveCount(0);
    await page.getByTestId('events-filter-status').selectOption('');
    await page.getByTestId('events-search').fill('هیچ‌چیز-پیدا-نمی‌شود');
    await expect(page.getByTestId('events-empty-filter')).toBeVisible();
    await page.getByTestId('events-clear-filters').click();
    await expect(page.getByTestId('events-board')).toBeVisible();
    await expect(page.getByTestId('events-search')).toHaveValue('');
  });

  test('all-day can be set and location/description can be cleared from the edit modal', async ({ page, request }) => {
    await signIn(page);
    await page.goto('/events');
    await expect(page.getByTestId('events-board')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId(`event-edit-${ids.today}`).click();
    const allDay = page.getByTestId('event-all-day');
    await expect(allDay).not.toBeChecked();
    await allDay.check();
    await page.getByLabel('مکان').fill('');
    await page.getByLabel('توضیح').fill('');
    await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
    await expect(page.getByText('رویداد ویرایش شد.')).toBeVisible({ timeout: 15_000 });

    const card = page.getByTestId(`event-card-${ids.today}`);
    await expect(card).toContainText('تمام روز');
    await expect(card).not.toContainText('اتاق الف');

    const fetched = await request.get(`${API}/events/${ids.today}`, { headers: auth(session) });
    const data = (await fetched.json()).data as { all_day: boolean; location: string | null; description: string | null };
    expect(data.all_day).toBe(true);
    expect(data.location).toBeNull();
    expect(data.description).toBeNull();
  });

  test.afterAll(async ({ request }) => {
    for (const id of Object.values(ids)) {
      await request.delete(`${API}/events/${id}`, { headers: auth(session) });
    }
  });
});
