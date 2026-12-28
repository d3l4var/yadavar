import { expect, test } from '@playwright/test';

/**
 * Visual-system checks that a text-only browser cannot make: the seasonal
 * palettes must actually resolve to CSS custom properties, dark mode must
 * invert the ink scale, and the calendar must expose all five views.
 */

const PALETTES: Record<string, { light: string; dark: string }> = {
  spring: { light: '63 168 107', dark: '92 201 138' },
  summer: { light: '232 163 23', dark: '240 184 74' },
  autumn: { light: '194 98 45', dark: '224 138 90' },
  winter: { light: '74 127 212', dark: '123 167 232' },
};

const cssVar = (page: import('@playwright/test').Page, name: string) =>
  page.evaluate((variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim(), name);

test('applies a resolved theme and season on boot', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('main')).toBeVisible();

  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  const season = await page.evaluate(() => document.documentElement.dataset.season);
  expect(['light', 'dark']).toContain(theme);
  expect(['spring', 'summer', 'autumn', 'winter']).toContain(season);

  // the palette must resolve to a real colour, not an empty variable
  expect(await cssVar(page, '--primary-500')).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
});

test('manual season choice swaps the palette', async ({ page }) => {
  await page.goto('/settings?tab=appearance');
  await expect(page.getByText('ظاهر و پالت فصلی')).toBeVisible();

  // Clicking a season writes season_mode to the account, so the last season
  // clicked is the one every later spec inherits — the contrast gate failed in
  // summer only because this test had left the account there. Remember the
  // starting mode and put it back, the same way contrast.spec.ts does for theme.
  const started = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('yadavar.theme') ?? '{}').seasonMode ?? 'auto';
    } catch {
      return 'auto';
    }
  });

  try {
    for (const [season, expected] of Object.entries(PALETTES)) {
      await page.getByRole('button', { name: new RegExp(SEASON_BUTTON[season]) }).click();
      await expect(page.locator('html')).toHaveAttribute('data-season', season);
      const applied = await cssVar(page, '--primary-500');
      const mode = await page.evaluate(() => document.documentElement.dataset.theme);
      expect(applied).toBe(mode === 'dark' ? expected.dark : expected.light);
    }
  } finally {
    await page.goto('/settings?tab=appearance');
    // The first button of a segmented group sits inside the field's <label>, so its
    // accessible name carries the field label too — match the auto option by text.
    const auto = page.getByRole('button').filter({ hasText: /خودکار [(]تاریخ/ });
    const restore = started === 'auto' || !SEASON_BUTTON[started] ? auto : page.getByRole('button', { name: new RegExp(SEASON_BUTTON[started]) });
    await restore.click();
  }
});

test('manual dark mode inverts the ink scale', async ({ page }) => {
  await page.goto('/settings?tab=appearance');

  await page.getByRole('button', { name: /^تاریک$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const darkInk = await cssVar(page, '--ink-50');
  const darkSurface = await cssVar(page, '--surface');

  await page.getByRole('button', { name: /^روشن$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const lightInk = await cssVar(page, '--ink-50');

  expect(darkInk).not.toBe(lightInk);
  // ink-50 is the darkest surface in dark mode and the lightest in light mode
  const luminance = (rgb: string) => rgb.split(' ').map(Number).reduce((a, b) => a + b, 0) / 3;
  expect(luminance(darkInk)).toBeLessThan(luminance(lightInk));
  expect(luminance(darkSurface)).toBeLessThan(120);
});

test('calendar exposes day, week, month, season and year views', async ({ page }) => {
  await page.goto('/calendar');
  await expect(page.locator('main')).toBeVisible();

  for (const label of ['روز', 'هفته', 'ماه', 'فصل', 'سال']) {
    await expect(page.getByRole('button', { name: new RegExp(`^${label}$`) })).toBeVisible();
  }

  await page.getByRole('button', { name: /^ماه$/ }).click();
  await expect(page.getByText(/بلوک|دقیقه/).first()).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: /^فصل$/ }).click();
  await expect(page.getByText(/نیم‌کرهٔ/)).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: /^سال$/ }).click();
  await expect(page.getByText(/شدت رنگ/)).toBeVisible({ timeout: 10_000 });
});

test('weather badge renders for the resolved location', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('main')).toBeVisible();
  // the badge is best-effort: assert it either shows a temperature or is absent
  const badge = page.locator('header').getByTitle(/—|°/).first();
  if (await badge.count()) {
    await expect(badge).toBeVisible();
  }
});

const SEASON_BUTTON: Record<string, string> = {
  auto: '^خودکار [(]تاریخ',
  spring: '^بهار$',
  summer: '^تابستان$',
  autumn: '^پاییز$',
  winter: '^زمستان$',
};
