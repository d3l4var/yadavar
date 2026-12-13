import { expect, test } from '@playwright/test';

/**
 * A1 — the floating assistant, end to end.
 *
 * What is asserted is what the product promises: the panel says it is read-only,
 * an answer names the records it came from, and a question outside the planner's
 * three shapes gets an honest refusal instead of a confident invention.
 */

test.describe('agent assistant (A1)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-panel')).toBeVisible();
  });

  test('answers "what is today" and shows what it read', async ({ page }) => {
    await expect(page.getByText(/فقط می‌خواند|Read-only/)).toBeVisible();

    await page.getByTestId('agent-question').fill('برنامهٔ امروز من چیست؟');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const answer = page.getByTestId('agent-answer');
    await expect(answer).toBeVisible({ timeout: 15_000 });

    // The answer mentions the calendar and the tasks — the two reads it planned.
    await expect(answer).toContainText(/بلوک|block/);
    await expect(answer).toContainText(/کار|task/);

    // And it says which tools produced it, instead of asking for trust.
    const calls = page.getByTestId('agent-tool-calls');
    await expect(calls).toBeVisible();
    await expect(calls).toContainText('calendar.entries');
    await expect(calls).toContainText('tasks.list');
  });

  test('refuses a question it does not understand, naming what it can do', async ({ page }) => {
    await page.getByTestId('agent-question').fill('قیمت دلار چقدر است؟');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const answer = page.getByTestId('agent-answer');
    await expect(answer).toBeVisible({ timeout: 15_000 });
    await expect(answer).toContainText(/امروز|today/);
    // No tool was called, so the "what it read" list is absent.
    await expect(page.getByTestId('agent-tool-calls')).toHaveCount(0);
  });

  test('offers no way to change anything', async ({ page }) => {
    const panel = page.getByTestId('agent-panel');
    // A read-only copilot must not look like it can write.
    await expect(panel.getByRole('button', { name: /ایجاد|create|حذف|delete|ذخیره|save/i })).toHaveCount(0);
  });
});
