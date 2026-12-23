import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Deep links between pages and Settings tabs.
 *
 * Tabbing Settings turned bare /settings links into silent wrong-tab landings:
 * the recovery card's «ساعت کاری‌ات را ثبت کن» pointed at /settings while the
 * working-hours control lives on the planning tab. Route-scripted so the
 * no-free-time state is deterministic.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eDeeplink12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const context = {
  now: new Date().toISOString(),
  timezone: 'Asia/Tehran',
  local_date: '2026-12-23',
  capacity: { known: false },
  free_windows: [],
};

const disruption = {
  kind: 'overloaded',
  severity: 'medium',
  message_key: 'recovery.disruption.overloaded',
  detail: { count: 1 },
};

test.describe('settings deep links', () => {
  test.describe.configure({ timeout: 60_000 });
  let session: Session;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-deeplink',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Deeplink E2E',
    });
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('the recovery card link opens the planning tab where working hours are created', async ({ page }) => {
    await page.route('**/api/v1/planning/disruptions', (route) =>
      route.fulfill({ json: { success: true, data: { disruptions: [disruption], context } } }),
    );
    await page.route('**/api/v1/planning/recovery', (route) =>
      route.fulfill({ json: { success: true, data: { change_set: null, disruptions: [], reason: 'no_free_time', context } } }),
    );

    await signIn(page);
    await page.goto('/');
    await expect(page.getByTestId('disruption-card')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('recovery-rebuild').click();
    const link = page.getByTestId('recovery-working-hours-link');
    await expect(link).toBeVisible({ timeout: 20_000 });
    await expect(link).toHaveAttribute('href', '/settings?tab=planning');

    await link.click();
    await expect(page).toHaveURL(/\/settings\?tab=planning/);
    await expect(page.getByTestId('planning-profiles')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('create-working-hours')).toBeVisible();
  });
});
