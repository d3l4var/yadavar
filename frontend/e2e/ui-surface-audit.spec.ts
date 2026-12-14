import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * UI surface audit — does every page a user can reach actually render, and does it
 * say something useful when there is nothing to show?
 *
 * Two failure modes this catches that a feature test does not:
 *   * a page that throws on load (a broken query, a missing field) — the user sees a
 *     blank shell and no error;
 *   * a page that renders nothing at all for a fresh account, with no explanation —
 *     "empty" and "broken" look identical to someone who just signed up.
 *
 * The account is brand new, so every page here is in its empty state by construction.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eSurface12345!';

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

const PAGES = [
  { path: '/today', name: 'today' },
  { path: '/tasks', name: 'tasks' },
  { path: '/notes', name: 'notes' },
  { path: '/calendar', name: 'calendar' },
  { path: '/events', name: 'events' },
  { path: '/labels', name: 'labels' },
  { path: '/planning', name: 'planning' },
  { path: '/ai', name: 'ai' },
  { path: '/settings', name: 'settings' },
];

test.describe('UI surface audit', () => {
  test.describe.configure({ timeout: 180_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    // Hooks keep their own 45s budget even when the describe sets a longer one, and
    // `registerAccount` legitimately waits 61s when it hits the auth rate limit. Without
    // this the hook times out and the failure looks like a broken page.
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-surface',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Surface Audit',
    });
  });

  for (const page of PAGES) {
    test(`${page.name} renders for a fresh account, without a console error`, async ({ page: browserPage }) => {
      const errors: string[] = [];
      browserPage.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      browserPage.on('pageerror', (error) => errors.push(error.message));

      await signIn(browserPage, current);
      await browserPage.goto(page.path);

      // A rendered page has a heading. A blank shell does not.
      await expect(browserPage.locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });

      // And it is not an error screen.
      await expect(browserPage.getByText(/خطا|Error|Something went wrong/i)).toHaveCount(0);

      // Console errors are the early warning for a broken query; React's dev warnings
      // are not errors and are filtered by type already.
      expect(errors, `console errors on ${page.path}:\n${errors.join('\n')}`).toHaveLength(0);
    });
  }

  test('every empty page explains itself instead of showing a blank area', async ({ page: browserPage }) => {
    await signIn(browserPage, current);

    // These are the surfaces where "nothing yet" is the normal first state. Each must
    // render the shared empty state: an empty list with no sentence reads as a bug.
    // Asserting the component (not a word) keeps the test from breaking every time
    // someone improves the copy.
    //
    // The promise is "never a blank area", not "always empty". Per page, the honest
    // question differs:
    //   * /tasks and /labels can be empty, and then must say so;
    //   * /notes is never empty — opening it creates today's daily note — and its list
    //     is a column of buttons, not a <ul>. It explains itself by listing the note and
    //     asking which one to open.
    // Asserting one shape for all three is what made this fail in a full run while
    // passing alone.
    for (const path of ['/tasks', '/labels']) {
      await browserPage.goto(path);
      await expect(browserPage.locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
      await expect(browserPage.getByRole('status').first()).toBeHidden({ timeout: 20_000 }).catch(() => undefined);
      const explained = browserPage.getByTestId('empty-state').or(browserPage.locator('main ul li').first());
      await expect(explained, `${path} shows neither content nor an empty state`).toBeVisible({ timeout: 20_000 });
    }

    await browserPage.goto('/notes');
    await expect(browserPage.locator('h1, h2').first()).toBeVisible({ timeout: 20_000 });
    // A blank region is short: the heading plus a toolbar. A region that explains
    // itself carries the note list and the prompt to pick one.
    const notesText = (await browserPage.locator('main').innerText()) ?? '';
    expect(notesText.length, '/notes renders an empty region').toBeGreaterThan(150);
    expect(notesText).toMatch(/یادداشت|note/i);
  });
});
