import { expect, test } from '@playwright/test';

/**
 * UI health gate.
 *
 * The journey specs prove that specific features work; this one proves the app
 * is *clean* on every page: no console errors, no raw i18n keys, no `undefined`
 * or `NaN` leaking into the DOM, no horizontal overflow at 375px, and a visible
 * primary heading. Those are the defects a user notices immediately and no
 * feature test catches.
 *
 * Every page runs in **both** languages. The app is RTL by default, so an
 * LTR-only class (`mr-4`, `text-right`) looks correct in Persian and wrong in
 * English — running the same assertions in `en` is what catches it.
 */

const PAGES: Array<{ path: string; name: string }> = [
  { path: '/', name: 'today' },
  { path: '/calendar', name: 'calendar' },
  { path: '/tasks', name: 'tasks' },
  { path: '/notes', name: 'notes' },
  { path: '/events', name: 'events' },
  { path: '/labels', name: 'labels' },
  { path: '/settings', name: 'settings' },
];

// All three shipped locales. Arabic is RTL like Persian but its strings are
// longer and differently shaped, so a layout that only fits fa/en can still
// overflow or truncate in ar (#183).
const LANGS = [
  { code: 'fa', dir: 'rtl' },
  { code: 'en', dir: 'ltr' },
  { code: 'ar', dir: 'rtl' },
] as const;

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

for (const lang of LANGS) {
  for (const page of PAGES) {
    test(`${page.name} [${lang.code}]: renders clean at 375px`, async ({ page: browserPage }) => {
      const errors: string[] = [];
      browserPage.on('console', (message) => {
        if (message.type() !== 'error') return;
        const text = message.text();
        if (IGNORED.some((pattern) => pattern.test(text))) return;
        errors.push(text);
      });
      browserPage.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

      await browserPage.addInitScript((code) => {
        localStorage.setItem('yadavar.lang', code);
      }, lang.code);

      await browserPage.setViewportSize({ width: 375, height: 800 });
      await browserPage.goto(page.path);
      await expect(browserPage.locator('main')).toBeVisible({ timeout: 15_000 });
      await browserPage.waitForTimeout(800);

      const body = await browserPage.locator('body').innerText();

      // 1. The document direction follows the language.
      expect(await browserPage.locator('html').getAttribute('dir')).toBe(lang.dir);
      expect(await browserPage.locator('html').getAttribute('lang')).toBe(lang.code);

      // 2. No console or runtime errors.
      expect(errors, `console errors on ${page.path} (${lang.code})`).toEqual([]);

      // 3. No untranslated keys: the locale files are flat, so a missing key
      //    renders as `namespace.key` and is impossible to miss.
      const rawKeys = body.match(
        /\b(calendar|tasks|notes|events|labels|planning|settings|ai|auth|common|errors|nextAction|auditLog|suggested|discovery)\.[a-zA-Z][a-zA-Z0-9.]*/g,
      );
      expect(rawKeys, `raw i18n keys on ${page.path} (${lang.code}): ${rawKeys?.slice(0, 5).join(', ')}`).toBeNull();

      // 4. No leaked JS values.
      expect(body, `undefined/NaN leaked on ${page.path} (${lang.code})`).not.toMatch(/\b(undefined|NaN|null)\b/);

      // 5. No horizontal overflow at phone width — the check that catches an
      //    LTR-only margin in an RTL layout and vice versa.
      const overflow = await browserPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow on ${page.path} (${lang.code})`).toBeLessThanOrEqual(2);

      // 6. The page has content, not a blank shell.
      expect(body.trim().length, `empty page ${page.path} (${lang.code})`).toBeGreaterThan(40);

      // 7. No physical-direction utilities in the rendered tree. `mr-4` /
      //    `text-right` are correct in RTL and mirrored in LTR, so they look
      //    fine in Persian and wrong in English. Logical utilities (`me-4`,
      //    `text-end`) are correct in both.
      const physical = await browserPage.evaluate(() => {
        const offenders: string[] = [];
        for (const element of Array.from(document.querySelectorAll('[class]'))) {
          const classes = element.getAttribute('class') ?? '';
          if (/\b(?:mr|ml|pr|pl)-\d/.test(classes) || /\btext-(?:right|left)\b/.test(classes)) {
            offenders.push(`${element.tagName.toLowerCase()}.${classes.slice(0, 60)}`);
          }
        }
        return offenders.slice(0, 5);
      });
      expect(physical, `physical direction classes on ${page.path} (${lang.code})`).toEqual([]);
    });
  }
}

test('the AI settings card sits on the assistant tab, and the removed panels stay gone', async ({ page }) => {
  await page.goto('/settings?tab=assistant');
  const card = page.getByTestId('ai-provider');
  await expect(card).toBeVisible({ timeout: 15_000 });
  // The card must name the provider the registry reports, not a placeholder.
  await expect(card).toContainText(/local-extractive|هوش مصنوعی/);
  // The AI activity report (audit panel) and the brochure cards left Settings.
  await expect(page.getByTestId('audit-log-panel')).toHaveCount(0);

  await page.goto('/settings');
  await expect(page.getByTestId('settings-tabs')).toBeVisible();
  await expect(page.getByTestId('ai-workbench')).toHaveCount(0);

  // The workbench moved to the notes it analyses.
  await page.goto('/notes');
  await expect(page.getByTestId('ai-workbench')).toBeVisible({ timeout: 15_000 });
});

test('Escape closes the task drawer without leaving the page', async ({ page }) => {
  await page.goto('/tasks');
  const row = page.locator('main li p').first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();

  // The drawer is a dialog; Escape must close it — a keyboard user has no other
  // way out of a modal that traps focus.
  const dialog = page.getByRole('dialog');
  await expect(dialog.first()).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });
});