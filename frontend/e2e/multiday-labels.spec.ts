import { expect, test } from '@playwright/test';

/**
 * Multi-day spans and labels — the two things a block or an event needs to be
 * understandable: what it is tagged with, and every day it occupies.
 */

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * A three-day window that lies entirely inside the current Persian week
 * (Saturday..Friday): Monday 09:00 → Wednesday 18:00.
 *
 * A block that starts *today* spans more than one column only if today is not
 * the last day of the week. On a Friday the week view has a single column left,
 * so "shows on every day it covers" failed every Friday — the test built its
 * fixture around `now` without asking what day `now` is.
 */
function weekWindow(): { start: Date; end: Date } {
  const start = new Date();
  start.setHours(9, 0, 0, 0);
  const daysSinceSaturday = (start.getDay() + 1) % 7; // Sat=0 … Fri=6
  start.setDate(start.getDate() - daysSinceSaturday + 2); // Monday of this week
  const end = new Date(start);
  end.setDate(end.getDate() + 2); // Wednesday
  end.setHours(18, 0, 0, 0);
  return { start, end };
}

test('a multi-day block shows on every day it covers and keeps its labels', async ({ page }) => {
  const title = `بلوک چندروزه ${Date.now()}`;
  const { start, end } = weekWindow();

  await page.goto('/calendar');
  await expect(page.getByRole('button', { name: /هفته/ })).toBeVisible();

  await page.getByRole('button', { name: /^بلوک$/ }).click();
  await page.getByLabel('عنوان').fill(title);
  await page.locator('input[type="datetime-local"]').first().fill(localInput(start));
  await page.locator('input[type="datetime-local"]').nth(1).fill(localInput(end));

  // pick the first two labels offered by the picker
  const labelButtons = page.locator('[data-testid^="label-"]');
  await expect(labelButtons.first()).toBeVisible({ timeout: 15_000 });
  const labelCount = await labelButtons.count();
  await labelButtons.nth(0).click();
  if (labelCount > 1) await labelButtons.nth(1).click();

  await page.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(page.getByText('بلوک تقویم ساخته شد', { exact: false })).toBeVisible({ timeout: 15_000 });

  // the same block must render in more than one day column
  const chips = page.getByText(title, { exact: true });
  await expect(chips.first()).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => chips.count(), { timeout: 15_000 })
    .toBeGreaterThan(1);

  // and it must carry its labels
  await expect(page.getByText('چندروزه').first()).toBeVisible();

  // open it again: the picker must come back with the saved labels
  await chips.first().click();
  const pressed = page.locator('[data-testid^="label-"][aria-pressed="true"]');
  await expect.poll(async () => pressed.count()).toBeGreaterThan(0);

  // clean up
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: /حذف/ }).click();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0, { timeout: 15_000 });
});

test('an event can be edited and re-labelled', async ({ page }) => {
  const title = `رویداد ${Date.now()}`;
  const edited = `${title} ویرایش‌شده`;

  await page.goto('/events');
  await page.getByRole('button', { name: /^رویداد$/ }).first().click();
  await page.getByLabel('عنوان').fill(title);

  const labelButtons = page.locator('[data-testid^="label-"]');
  if (await labelButtons.count()) await labelButtons.nth(0).click();

  await page.getByRole('button', { name: 'ثبت', exact: true }).click();
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

  // open the edit dialog from the row
  await page.locator('[data-testid^="event-edit-"]').first().click();
  await expect(page.getByText('ویرایش رویداد')).toBeVisible();

  await page.getByLabel('عنوان').fill(edited);
  await page.getByLabel('مکان').fill('سالن جلسات');
  await page.getByRole('button', { name: 'ذخیره', exact: true }).click();

  await expect(page.getByText(edited, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('سالن جلسات').first()).toBeVisible();
});
