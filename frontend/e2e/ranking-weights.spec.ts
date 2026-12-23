import { expect, test } from '@playwright/test';

/**
 * "Why did this come first?" — answered with the actual weights.
 *
 * The ranking is a weighted sum of six components and the product only ever showed the
 * result. This card shows the arithmetic and, just as importantly, says who may change
 * it: `PATCH /ranking/weights` is operator-only and closed by default, so a form here
 * would be a button that fails for almost everyone.
 */

test('the ranking card shows the active weights and where they come from', async ({ page }) => {
  await page.goto('/settings?tab=planning');

  const card = page.getByTestId('ranking-weights');
  await expect(card).toBeVisible({ timeout: 20_000 });

  // All six components are named: a partial list would be a worse answer than none.
  for (const key of ['p', 'd', 'i', 'e', 'h', 'c']) {
    await expect(card.getByTestId(`ranking-weight-${key}`)).toBeVisible();
  }

  // The version line ties the numbers to a specific, immutable version.
  await expect(card.getByTestId('ranking-version')).toContainText(/نسخه|version/i);

  // And it does not pretend the user can change them.
  await expect(card).toContainText(/اپراتور|operator/i);
  await expect(card.getByRole('button', { name: /ذخیره|save|تغییر|change/i })).toHaveCount(0);
});
