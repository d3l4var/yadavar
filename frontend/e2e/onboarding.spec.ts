import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * v0.37 (C+D) — problem-first onboarding.
 *
 * A fresh account lands on Today and is asked for its current knot, not for a
 * tool. The choice is stored in users.preferences.onboarding, so it must
 * survive a reload (and another browser) — the second assertion reads it back
 * from GET /users/me instead of trusting the UI.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eOnboard12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar.lang', 'fa');
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('problem-first onboarding (v0.37)', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-onboarding',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Onboarding E2E',
    });
  });

  test('a fresh account sees the card, picks a problem, and the choice is stored', async ({ page, request }) => {
    await signIn(page, current);
    await page.goto('/');

    await expect(page.getByTestId('onboarding-card')).toBeVisible();
    await page.getByTestId('onboarding-time').click();
    await expect(page).toHaveURL(/\/calendar/);

    const me = await request.get(`${API}/users/me`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    const prefs = (await me.json()).data.preferences as { onboarding?: { done?: boolean; problem?: string } };
    expect(prefs.onboarding?.done).toBe(true);
    expect(prefs.onboarding?.problem).toBe('time');

    await page.goto('/');
    await expect(page.getByTestId('onboarding-card')).toHaveCount(0);
  });

  test('the "hard to start" choice opens Quick Capture', async ({ page, request }) => {
    const other = await registerAccount(request, {
      api: API,
      prefix: 'e2e-onboarding-start',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Onboarding Start E2E',
    });
    await signIn(page, other);
    await page.goto('/');

    await expect(page.getByTestId('onboarding-card')).toBeVisible();
    await page.getByTestId('onboarding-start').click();
    await expect(page.locator('textarea[data-autofocus]')).toBeVisible();
  });
});
