import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Today's plan rows: an all-day block reads «تمام روز», and a block that began
 * before today is marked «ادامه» instead of pretending it starts this morning.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eTodayPlan12345!';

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

test.describe('today plan rows', () => {
  test.describe.configure({ timeout: 90_000 });
  let session: Session;
  let calendarId: string;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-today',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Today E2E',
    });
    const calendars = await request.get(`${API}/calendar/calendars`, { headers: auth(session) });
    calendarId = (await calendars.json()).data[0].id as string;
  });

  test('an all-day block shows all day, and a block spanning from yesterday shows continued', async ({ page, request }) => {
    const allDay = await request.post(`${API}/calendar/entries`, {
      headers: auth(session),
      data: {
        calendar_id: calendarId,
        entry_type: 'FIXED_COMMITMENT',
        title: `رویداد تمام‌روز ${Date.now()}`,
        all_day: true,
        start_at: at(0, 0),
        end_at: at(0, 23, 59),
      },
    });
    expect(allDay.ok(), await allDay.text()).toBeTruthy();
    const allDayId = (await allDay.json()).data.id as string;

    const spanning = await request.post(`${API}/calendar/entries`, {
      headers: auth(session),
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: `بلوک شبانه ${Date.now()}`,
        start_at: at(-1, 22),
        end_at: at(0, 6),
      },
    });
    expect(spanning.ok(), await spanning.text()).toBeTruthy();
    const spanningId = (await spanning.json()).data.id as string;

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
    await page.goto('/');

    const allDayRow = page.getByTestId(`today-row-${allDayId}`);
    await expect(allDayRow).toBeVisible({ timeout: 20_000 });
    await expect(allDayRow).toContainText('تمام روز');
    await expect(allDayRow).not.toContainText('00:00');

    const spanningRow = page.getByTestId(`today-row-${spanningId}`);
    await expect(spanningRow).toBeVisible();
    await expect(spanningRow).toContainText('ادامه');
    await expect(spanningRow).toContainText('22:00');

    for (const id of [allDayId, spanningId]) {
      await request.delete(`${API}/calendar/entries/${id}`, { headers: auth(session) });
    }
  });
});
