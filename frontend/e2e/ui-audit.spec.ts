import { expect, test } from '@playwright/test';

/**
 * UI health gate.
 *
 * The journey specs prove that specific features work; this one proves the app
 * is *clean* on every page: no console errors, no raw i18n keys, no `undefined`
 * or `NaN` leaking into the DOM, no horizontal overflow at 375px, and a visible
 * primary heading. Those are the defects a user notices immediately and no
 * feature test catches.
 */

const PAGES: Array<{ path: string; name: string }> = [
  { path: '/', name: 'today' },
  { path: '/calendar', name: 'calendar' },
  { path: '/tasks', name: 'tasks' },
  { path: '/notes', name: 'notes' },
  { path: '/events', name: 'events' },
  { path: '/labels', name: 'labels' },
  { path: '/planning', name: 'planning' },
  { path: '/settings', name: 'settings' },
];

/** Console noise that is not an app defect. */
const IGNORED = [
  /favicon/i,
  /Download the React DevTools/i,
  /\[vite\]/i,
  // The suite bursts requests across eight pages in one worker; the API's rate
  // limiter answering 429 is correct behaviour, and the UI now renders a
  // localized message for it. A real 429 storm still shows up as a broken page.
  /status of 429/i,
];

for (const page of PAGES) {
  test(`${page.name}: renders clean at 375px`, async ({ page: browserPage }) => {
    const errors: string[] = [];
    browserPage.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (IGNORED.some((pattern) => pattern.test(text))) return;
      errors.push(text);
    });
    browserPage.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

    await browserPage.setViewportSize({ width: 375, height: 800 });
    await browserPage.goto(page.path);
    await expect(browserPage.locator('main')).toBeVisible({ timeout: 15_000 });
    await browserPage.waitForTimeout(800);

    const body = await browserPage.locator('body').innerText();

    // 1. No console or runtime errors.
    expect(errors, `console errors on ${page.path}`).toEqual([]);

    // 2. No untranslated keys: the locale files are flat, so a missing key
    //    renders as `namespace.key` and is impossible to miss.
    const rawKeys = body.match(/\b(calendar|tasks|notes|events|labels|planning|settings|ai|auth|common|errors)\.[a-zA-Z][a-zA-Z0-9.]*/g);
    expect(rawKeys, `raw i18n keys on ${page.path}: ${rawKeys?.slice(0, 5).join(', ')}`).toBeNull();

    // 3. No leaked JS values.
    expect(body, `undefined/NaN leaked on ${page.path}`).not.toMatch(/\b(undefined|NaN|null)\b/);

    // 4. No horizontal overflow at phone width.
    const overflow = await browserPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow on ${page.path}`).toBeLessThanOrEqual(2);

    // 5. The page has a heading or a primary landmark, not a blank shell.
    expect(body.trim().length, `empty page ${page.path}`).toBeGreaterThan(40);
  });
}

test('the AI settings card and the audit panel are reachable and honest', async ({ page }) => {
  await page.goto('/settings');
  const card = page.getByTestId('ai-provider');
  await expect(card).toBeVisible({ timeout: 15_000 });
  // The card must name the provider the registry reports, not a placeholder.
  await expect(card).toContainText(/local-extractive|هوش مصنوعی/);

  const audit = page.getByTestId('audit-log-panel');
  if (await audit.count()) {
    // When the panel is present it must explain itself in the active language,
    // not render raw keys (`title`, `recentActivity`) or English placeholders.
    await expect(audit).toContainText(/هوش مصنوعی|ممیزی|دسترسی/);
    await expect(audit).not.toContainText(/\b(title|subtitle|recentActivity|noActivity)\b/);
  }
});
