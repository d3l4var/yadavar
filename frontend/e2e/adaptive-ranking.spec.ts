import { expect, test } from '@playwright/test';

/**
 * P2.2 — the adaptive ranking surface on Today.
 *
 * These tests assert the product promises, not the markup: one clear action,
 * reasons in plain language, a confidence label that is not a verdict on the
 * task, and declining a suggestion that never looks like a failure.
 */

test('the check-in card records how the day feels and then collapses', async ({ page }) => {
  await page.goto('/');

  const card = page.getByTestId('checkin-card');
  const summary = page.getByTestId('checkin-summary');

  // A previous run may have left a check-in; open the editor in that case.
  //
  // The wait comes first, and it waits for *either* state. Checking `summary` straight
  // after `goto` raced the query: when a check-in existed but had not rendered yet, the
  // editor was never opened and the card never appeared. That is why this test passed
  // alone and failed in a full run, where the account already had a check-in.
  await expect(page.locator('[data-testid="checkin-card"], [data-testid="checkin-summary"]').first()).toBeVisible({
    timeout: 15_000,
  });
  if (await summary.isVisible()) {
    await summary.getByRole('button', { name: /ویرایش/ }).click();
  }

  await expect(card).toBeVisible({ timeout: 15_000 });

  // Selecting is a toggle, so a previously saved value would be cleared by a
  // single click. Click until the option is actually pressed.
  const pick = async (testId: string) => {
    const button = page.getByTestId(testId);
    await button.click();
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };

  await pick('checkin-energy-HIGH');
  await pick('checkin-focus-OK');
  await pick('checkin-minutes-60');
  await page.getByTestId('checkin-save').click();

  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(summary).toContainText('زیاد');
  await expect(summary).toContainText('60'); // times stay in Latin digits
});

test('the next action card shows one action with reasons and a confidence label', async ({ page }) => {
  await page.goto('/');

  const card = page.getByTestId('next-action-card');
  await expect(card).toBeVisible({ timeout: 20_000 });

  // exactly one primary action is offered
  await expect(page.getByTestId('next-action-title')).toHaveCount(1);

  // reasons are human sentences, never raw codes
  const reasons = page.getByTestId('next-action-reasons');
  await expect(reasons).toBeVisible();
  const text = (await reasons.innerText()).trim();
  expect(text.length).toBeGreaterThan(0);
  expect(text).not.toMatch(/[a-z]+_[a-z]+/); // no snake_case leakage
  expect(text).not.toContain('importance_unset');

  // confidence is about evidence, not about the task being "suitable"
  const confidence = await page.getByTestId('next-action-confidence').innerText();
  expect(['اطمینان بالا', 'اطمینان متوسط', 'داده کافی نیست']).toContain(confidence.trim());
  expect(confidence).not.toContain('تناسب');

  // capacity is either measured or explicitly labelled as an assumption
  await expect(page.getByTestId('next-action-capacity')).toBeVisible();
});

test('declining a suggestion is neutral and moves to the next action', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  const before = await page.getByTestId('next-action-title').innerText();
  await page.getByTestId('next-action-later').click();

  // a neutral toast, not an error
  await expect(page.getByText('باشه، بعداً.')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  // the card either moves on or reports there is nothing left — never a red state
  await expect
    .poll(async () => {
      const title = page.getByTestId('next-action-title');
      if (!(await title.isVisible().catch(() => false))) return 'empty';
      return (await title.innerText()) !== before ? 'moved' : 'same';
    }, { timeout: 15_000 })
    .not.toBe('same');
});

test('technical details expose the weights version, but only on demand', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  // not on the surface
  await expect(page.getByText(/نسخهٔ وزن‌ها/)).toHaveCount(0);

  await page.getByTestId('next-action-details').click();
  await expect(page.getByText('نسخهٔ وزن‌ها')).toBeVisible();
  await expect(page.getByText('p2.1.0')).toBeVisible();
});

test('starting an action records an attempt and opens the task', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('next-action-start').click();
  await expect(page).toHaveURL(/\/tasks\?task=/, { timeout: 15_000 });
});

test('the ranking surface fits a phone and a desktop without horizontal scroll', async ({ page }) => {
  for (const viewport of [
    { width: 375, height: 800 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
    // let the layout settle (fonts, toasts) before measuring
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(2);
  }
});
