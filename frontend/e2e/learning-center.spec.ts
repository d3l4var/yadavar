import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A-009 — Learning Center.
 *
 * A brand-new account sees the tour lesson on Today («از کجا شروع کنم؟»), the
 * lesson's one action leads to Tasks, and the card can be dismissed for the
 * day. The lesson is chosen from the day's real signals, so an account with no
 * signals and enough tasks gets no card at all.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eLearningCenter123!';

test.describe('learning center (A-009)', () => {
  test('a new account gets the tour lesson, its action leads to tasks, and it can be dismissed', async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-learning',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Learning E2E',
    });
    const headers = { authorization: `Bearer ${session.token}` };

    const report = await request.get(`${API}/learning/lessons`, { headers });
    expect(report.ok(), await report.text()).toBeTruthy();
    const body = await report.json();
    expect((body.data.lessons as Array<{ topic: string }>).map((lesson) => lesson.topic)).toEqual(['first_steps']);

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto('/');
    const card = page.getByTestId('learning-card');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText('آموزش کوتاه');

    const lesson = card.getByTestId('learning-lesson-first_steps');
    await expect(lesson).toBeVisible();
    await expect(lesson).toContainText('از کجا شروع کنم؟');

    // The lesson's one step is where it can actually be done.
    await card.getByTestId('learning-action-first_steps').click();
    await expect(page).toHaveURL(/\/tasks/);

    // Dismissed for the day: gone now and after a reload.
    await page.goto('/');
    await page.getByTestId('learning-dismiss').click();
    await expect(page.getByTestId('learning-card')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('learning-card')).toHaveCount(0);
  });
});
