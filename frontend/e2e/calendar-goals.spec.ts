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

import { API } from './base-url';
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
    // The browser renders the month in the user's calendar timezone, not
    // the CI runner's local timezone. At UTC month boundaries (e.g. 20:30Z
    // on the last day in Tehran), host-local getMonth() can target the wrong
    // month and make a correctly-created goal invisible in the UI.
    const dateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: string) => dateParts.find((item) => item.type === type)!.value;
    const month = `${part('year')}-${part('month')}`;
    const todayInCalendarTimezone = `${month}-${part('day')}`;
    const goal = await request.post(`${API}/calendar/entries`, {
      headers,
      data: {
        calendar_id: calendarId,
        entry_type: 'FIXED_COMMITMENT',
        title: 'هفتهٔ نوشتن پایان‌نامه',
        all_day: true,
        // Persist exact calendar-local day boundaries as ISO instants.
        start_at: new Date(`${month}-03T00:00:00+03:30`),
        end_at: new Date(`${month}-06T23:59:59+03:30`),
        label_ids: [labelId],
      },
    });
    expect(goal.ok(), await goal.text()).toBeTruthy();
    const goalId = (await goal.json()).data.id;

    const goalsResponse = await request.get(
      `${API}/calendar/goals?view=month&anchor=${todayInCalendarTimezone}`,
      { headers },
    );
    expect(goalsResponse.ok(), await goalsResponse.text()).toBeTruthy();
    const visibleGoalIds = ((await goalsResponse.json()).data.goals as Array<{ id: string }>).map((item) => item.id);
    expect(visibleGoalIds).toContain(goalId);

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

  test('an all-day entry from before the goal contract is still a goal', async ({ request }) => {
    const headers = { authorization: `Bearer ${current.token}` };
    const calendars = await request.get(`${API}/calendar/calendars`, { headers });
    const calendarId = (await calendars.json()).data[0].id as string;

    // An ordinary all-day entry in a past month: no goal flag, no new column —
    // the same shape entries had before the Goal contract existed.
    const created = await request.post(`${API}/calendar/entries`, {
      headers,
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: `هدف قدیمی ${Date.now()}`,
        all_day: true,
        start_at: new Date('2024-06-10T00:00:00+03:30'),
        end_at: new Date('2024-06-12T23:59:59+03:30'),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;

    // The goals read is "every all-day entry in the period", so the old entry is
    // shown as a goal instead of being ignored.
    const goals = await request.get(`${API}/calendar/goals?view=month&anchor=2024-06-15`, { headers });
    expect(goals.ok(), await goals.text()).toBeTruthy();
    const ids = ((await goals.json()).data.goals as Array<{ id: string }>).map((goal) => goal.id);
    expect(ids).toContain(id);
  });

  test('a period without goals says so instead of showing an empty area', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/calendar');
    await page.getByTestId('cal-view-year').click();

    await expect(page.getByTestId('goal-section')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('goal-section')).toContainText(/هدف/);
  });



  test('converting a timed block to a Goal previews the change and can restore its original clock times', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/calendar');
    await page.getByTestId('calendar-create-block').click();
    await page.getByTestId('entry-title').fill('Goal conversion undo');
    const start = page.getByTestId('entry-time-start');
    const end = page.getByTestId('entry-time-end');
    const originalStart = await start.inputValue();
    const originalEnd = await end.inputValue();

    await page.getByTestId('entry-all-day').check();
    await expect(page.getByTestId('goal-conversion-preview')).toBeVisible();
    await expect(page.getByTestId('entry-goal-start')).toBeVisible();
    await page.getByTestId('goal-conversion-undo').click();

    await expect(page.getByTestId('entry-all-day')).not.toBeChecked();
    await expect(page.getByTestId('entry-time-start')).toHaveValue(originalStart);
    await expect(page.getByTestId('entry-time-end')).toHaveValue(originalEnd);
    await expect(page.getByTestId('goal-conversion-preview')).toHaveCount(0);
  });


  test('a block that crosses midnight restores its end date after a Goal round-trip', async ({ page }) => {
    // The default block times are derived from "now", so this case only showed up
    // in CI after 22:00 Tehran (23:00 → 00:00 next day). Pin the times so the
    // regression is covered at every hour.
    await signIn(page, current);
    await page.goto('/calendar');
    await page.getByTestId('calendar-create-block').click();
    await page.getByTestId('entry-title').fill('Midnight goal round-trip');
    const { day, next } = await page.evaluate(() => {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());
      const [y, m, d] = day.split('-').map(Number);
      return { day, next: new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10) };
    });
    await page.getByTestId('entry-time-start').fill(`${day}T23:00`);
    await page.getByTestId('entry-time-end').fill(`${next}T00:00`);

    await page.getByTestId('entry-all-day').check();
    await expect(page.getByTestId('goal-conversion-preview')).toBeVisible();
    await page.getByTestId('goal-conversion-undo').click();

    await expect(page.getByTestId('entry-time-start')).toHaveValue(`${day}T23:00`);
    await expect(page.getByTestId('entry-time-end')).toHaveValue(`${next}T00:00`);
  });


  test('date-only goals use calendar-local midnight across 23-hour and 25-hour DST days', async ({ page, request }) => {
    const headers = { authorization: `Bearer ${current.token}` };
    const calendarName = `DST goals ${Date.now()}`;
    const createdCalendar = await request.post(`${API}/calendar/calendars`, {
      headers,
      data: { name: calendarName, timezone: 'Europe/Berlin' },
    });
    expect(createdCalendar.ok(), await createdCalendar.text()).toBeTruthy();

    await signIn(page, current);
    await page.goto('/calendar');

    const cases = [
      { date: '2026-03-29', expectedHours: 23, expectedStart: '2026-03-28T23:00:00.000Z', expectedEnd: '2026-03-29T22:00:00.000Z' },
      { date: '2026-10-25', expectedHours: 25, expectedStart: '2026-10-24T22:00:00.000Z', expectedEnd: '2026-10-25T23:00:00.000Z' },
    ];

    for (const [index, item] of cases.entries()) {
      await page.getByTestId('calendar-create-block').click();
      await page.getByTestId('entry-title').fill(`DST goal ${index}`);
      const calendarSelect = page.getByTestId('entry-calendar-select');
      await calendarSelect.selectOption({ label: calendarName });
      await page.getByTestId('entry-all-day').check();
      await page.getByTestId('entry-goal-start').fill(item.date);
      await page.getByTestId('entry-goal-end').fill(item.date);

      const responsePromise = page.waitForResponse((response) =>
        response.url().includes('/calendar/entries') && response.request().method() === 'POST',
      );
      await page.locator('button.btn-primary').last().click();
      const response = await responsePromise;
      expect(response.ok(), await response.text()).toBeTruthy();
      const payload = (await response.json()).data as { start_at: string; end_at: string; all_day: boolean };
      expect(payload.all_day).toBe(true);
      expect(payload.start_at).toBe(item.expectedStart);
      expect(payload.end_at).toBe(item.expectedEnd);
      expect((new Date(payload.end_at).getTime() - new Date(payload.start_at).getTime()) / 3_600_000).toBe(item.expectedHours);
    }
  });
});
