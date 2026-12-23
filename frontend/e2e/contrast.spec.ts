import { expect, test } from '@playwright/test';

/**
 * Contrast guard (WCAG AA): walks the DOM in both themes across every route and
 * fails when any text falls below 4.5:1 (3:1 for large text).
 *
 * This is the regression net for the seasonal palettes: when a palette or a
 * component changes, an unreadable pair shows up here instead of in review.
 */
const ROUTES = ['/', '/tasks', '/notes', '/calendar', '/events', '/labels', '/settings'];

// 8 routes x 2 themes, each walking every text node in the DOM. That is minutes of
// work on a loaded machine, and the default 45s budget turned a slow test into a
// failure that looked like a contrast regression. The budget is the test's, not the
// product's.
test.describe.configure({ timeout: 180_000 });

test('every route meets WCAG AA contrast in light and dark mode', async ({ page }) => {
  const violations: Array<{ theme: string; route: string; ratio: number; text: string; fg: string; bg: string }> = [];

  // Switching the theme here writes the choice to the account's preferences, so
  // the last theme clicked is the one every later spec inherits. Remember the
  // starting mode and put it back: a suite where one test silently repaints the
  // account for the next one is how "today" started failing in dark mode only.
  await page.goto('/settings?tab=appearance');
  const startedIn = (await page.locator('html').getAttribute('data-theme')) ?? 'light';

  try {
  for (const theme of ['light', 'dark'] as const) {
    await page.goto('/settings?tab=appearance');
    await page.getByRole('button', { name: theme === 'dark' ? /^تاریک$/ : /^روشن$/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    for (const route of ROUTES) {
      await page.goto(route);
      await page.waitForTimeout(900);

      const found = await page.evaluate(() => {
        const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
        const lum = ([r, g, b]: number[]) => {
          const f = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const bgOf = (el: Element | null): number[] => {
          let node: Element | null = el;
          while (node) {
            const parts = parse(getComputedStyle(node).backgroundColor);
            if (parts.length >= 3 && (parts[3] ?? 1) > 0.5) return parts.slice(0, 3);
            node = node.parentElement;
          }
          return [255, 255, 255];
        };
        const out: Array<{ ratio: number; text: string; fg: string; bg: string }> = [];
        document.querySelectorAll('body *').forEach((el) => {
          const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 1);
          if (!hasText) return;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.6) return;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const fg = parse(style.color).slice(0, 3);
          const bg = bgOf(el);
          const l1 = lum(fg);
          const l2 = lum(bg);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const size = parseFloat(style.fontSize);
          const bold = Number(style.fontWeight) >= 600;
          const large = size >= 24 || (size >= 18.66 && bold);
          const min = large ? 3 : 4.5;
          if (ratio < min) {
            out.push({ ratio: Math.round(ratio * 100) / 100, text: (el.textContent ?? '').trim().slice(0, 40), fg: style.color, bg: `rgb(${bg.join(',')})` });
          }
        });
        return out;
      });

      for (const item of found) violations.push({ theme, route, ...item });
    }
  }

  } finally {
    await page.goto('/settings?tab=appearance');
    await page.getByRole('button', { name: startedIn === 'dark' ? /^تاریک$/ : /^روشن$/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', startedIn);
  }

  const report = violations.map((v) => `[${v.theme}] ${v.route} ${v.ratio}:1 "${v.text}" ${v.fg} on ${v.bg}`).join('\n');
  expect(violations, `contrast violations:\n${report}`).toEqual([]);
});