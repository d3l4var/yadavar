import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * هدف — the goals section of the aggregate calendar views.
 *
 * A goal is an all-day entry: a commitment that spans days («exam week», «trip»).
 * The month view must ring the days it covers in the goal's own label colour —
 * the same language as the week grid's all-day ring — and the section must
 * report the progress of the tasks scheduled into its block, from the server's
 * own numbers.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eGoals12345!';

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

test.describe('calendar goals', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-goals',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Goals E2E',
    });
  });

  test('an all-day goal rings its days in the month view and reports task progress', async ({ page, request }) => {
    const headers = { authorization: `Bearer ${current.token}` };

    // The label gives the goal its colour; a pale-but-real hue the ring can carry.
    const label = await request.post(`${API}/labels`, {
      headers,
      data: { name: `هدف ${Date.now()}`, family: 'PROJECT', color: '#C0392B' },
    });
    expect(label.ok(), await label.text()).toBeTruthy();
    const labelId = (await label.json()).data.id;

    // A calendar to host the goal block (a fresh account has one, but the ring
    // spec taught us not to assume it).
    const calendars = await request.get(`${API}/calendar/calendars`, { headers });
    let calendarId = (await calendars.json()).data[0]?.id as string | undefined;
    if (!calendarId) {
      const created = await request.post(`${API}/calendar/calendars`, { headers, data: { name: 'تقویم اهداف' } });
      expect(created.ok(), await created.text()).toBeTruthy();
      calendarId = (await created.json()).data.id;
    }

    // The goal itself: an all-day entry in the current month.
    const today = new Date();
    const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const goal = await request.post(`${API}/calendar/entries`, {
      headers,
      data: {
        calendar_id: calendarId,
        entry_type: 'FIXED_COMMITMENT',
        title: 'هفتهٔ نوشتن پایان‌نامه',
        all_day: true,
        start_at: new Date(`${month}-03T00:00:00`),
        end_at: new Date(`${month}-06T23:59:59`),
        label_ids: [labelId],
      },
    });
    expect(goal.ok(), await goal.text()).toBeTruthy();
    const goalId = (await goal.json()).data.id;

    // Two tasks live inside the goal block; one is already done. The section
    // must say 1 of 2 — its own arithmetic, not the client's.
    for (const [title, done] of [
      ['فصل دوم را بنویس', true],
      ['منابع را مرور کن', false],
    ] as Array<[string, boolean]>) {
      const task = await request.post(`${API}/tasks`, { headers, data: { title, block_id: goalId } });
      expect(task.ok(), await task.text()).toBeTruthy();
      if (done) {
        const taskId = (await task.json()).data.id;
        const complete = await request.post(`${API}/tasks/${taskId}/complete`, { headers, data: {} });
        expect(complete.ok(), await complete.text()).toBeTruthy();
      }
    }

    await signIn(page, current);
    await page.goto('/calendar');
    await page.getByTestId('cal-view-month').click();

    // The section exists and carries the goal with its server-side progress.
    await expect(page.getByTestId('goal-section')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('goal-card')).toHaveCount(1);
    await expect(page.getByTestId('goal-card').first()).toContainText('هفتهٔ نوشتن پایان‌نامه');
    await expect(page.getByTestId('goal-progress').first()).toContainText('1 از 2');
    await expect(page.getByTestId('goal-progress').first()).toContainText('50%');

    // And the visual change: the days the goal spans wear its colour as a ring.
    const ringed = page.locator('[data-goal-color="#C0392B"]');
    await expect(ringed.first()).toBeVisible();
    expect(await ringed.count()).toBeGreaterThanOrEqual(3);
  });

  test('a period without goals says so instead of showing an empty area', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/calendar');
    await page.getByTestId('cal-view-year').click();

    await expect(page.getByTestId('goal-section')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('goal-section')).toContainText(/هدف/);
  });
});
