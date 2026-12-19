import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * The history of one event.
 *
 * `schedule_history` records every change with its previous and new state, who caused it,
 * and the change set behind it — and nothing showed it. When an event moves and the user
 * did not move it, this is the only place the answer exists.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eHistory12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

/**
 * Open one block's drawer from the day view.
 *
 * The calendar opens on the *week* view, and the Persian week is Sat..Fri — so
 * an entry placed "tomorrow" lands in the next week whenever the suite runs on
 * a Friday and its chip never renders. Stepping the day view forward keeps the
 * fixture independent of the weekday.
 */
async function openEntry(page: Page, id: string, daysAhead: number) {
  await page.goto('/calendar');
  await page.getByTestId('cal-view-day').click();
  for (let i = 0; i < daysAhead; i += 1) {
    await page.getByTestId('cal-next').click();
  }
  await page.getByTestId(`cal-entry-${id}`).click();
}

test.describe('event history', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-history',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'History E2E',
    });
  });

  test('a moved event shows the change, and who made it', async ({ page, request }) => {
    const auth = { authorization: `Bearer ${current.token}` };
    const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth })).json();
    // A fixed local midday, not now+24h: the browser runs in Asia/Tehran, so a
    // late-evening run plus the +2h move below crossed midnight and the entry
    // landed on the next day, outside the day view this test opens.
    const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(
      new Date(Date.now() + 86_400_000),
    );
    const start = new Date(`${tomorrow}T10:00:00+03:30`);

    const title = `رویداد تاریخچه ${Date.now()}`;
    const created = await request.post(`${API}/calendar/entries`, {
      headers: auth,
      data: {
        calendar_id: calendars.data[0].id,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id;

    // A real change, so there is something to explain.
    const moved = await request.patch(`${API}/calendar/entries/${id}`, {
      headers: auth,
      data: {
        start_at: new Date(start.getTime() + 7_200_000).toISOString(),
        end_at: new Date(start.getTime() + 10_800_000).toISOString(),
      },
    });
    expect(moved.ok(), await moved.text()).toBeTruthy();

    await signIn(page, current);
    // Blocks open from the calendar chip: the entry panel is the only place
    // `schedule_history` is shown, because the ledger is keyed by entry id.
    await openEntry(page, id, 1);

    const toggle = page.getByTestId('event-history-toggle');
    await expect(toggle).toBeVisible({ timeout: 20_000 });
    await toggle.click();

    const row = page.getByTestId('event-history-row').first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    // The origin is named: "you" and "the planner" are different answers to "why did it move".
    await expect(row).toContainText(/توسط|By/);
  });

  test('an event that was never changed says so', async ({ page, request }) => {
    const auth = { authorization: `Bearer ${current.token}` };
    const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth })).json();
    // Same fixed midday anchor as the first test: the day view renders 06:00–23:00
    // only, so a now+48h fixture run after midnight Tehran never draws its chip.
    const dayAfter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(
      new Date(Date.now() + 172_800_000),
    );
    const start = new Date(`${dayAfter}T10:00:00+03:30`);

    const title = `بدون تغییر ${Date.now()}`;
    const created = await request.post(`${API}/calendar/entries`, {
      headers: auth,
      data: {
        calendar_id: calendars.data[0].id,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 1_800_000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id;

    await signIn(page, current);
    await openEntry(page, id, 2);

    await page.getByTestId('event-history-toggle').click();
    // Either the creation is recorded or nothing is — both are honest; an empty box is not.
    const empty = page.getByTestId('event-history-empty');
    const row = page.getByTestId('event-history-row').first();
    await expect(empty.or(row)).toBeVisible({ timeout: 20_000 });
  });
});
