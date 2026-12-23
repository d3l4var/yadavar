import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * P3.4 — registering an OAuth app in Settings.
 *
 * The secret is shown once and never again, so the test checks both halves of that
 * promise: the panel appears with the credentials, and after a reload it is gone
 * while the app itself remains.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eOAuth12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, { api: API, prefix: 'e2e-oauth', password: PASSWORD, timezone: 'Asia/Tehran', displayName: 'OAuth UI E2E' });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('OAuth client registration', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('an app can be registered, its secret shown once, and then deleted', async ({ page, request }) => {
    await page.goto('/settings?tab=integrations');
    const section = page.getByTestId('oauth-clients-settings');
    await expect(section).toBeVisible();
    await expect(page.getByTestId('oauth-client-list')).toContainText('هنوز اپی ثبت نشده است.');

    // The button stays disabled until the form can produce a valid client.
    await expect(page.getByTestId('oauth-client-add')).toBeDisabled();
    await page.getByTestId('oauth-client-name').fill('داشبورد تست');
    await page.getByTestId('oauth-client-redirects').fill('https://app.example/callback');
    await page.getByTestId('oauth-scope-calendar.read').click();
    await expect(page.getByTestId('oauth-client-add')).toBeEnabled();
    await page.getByTestId('oauth-client-add').click();

    const secretPanel = page.getByTestId('oauth-client-secret');
    await expect(secretPanel).toBeVisible();
    await expect(secretPanel).toContainText('ydv_client_');
    await expect(secretPanel).toContainText('ydv_secret_');

    await page.getByTestId('oauth-client-secret-dismiss').click();
    await expect(secretPanel).toHaveCount(0);

    const list = page.getByTestId('oauth-client-list');
    await expect(list).toContainText('داشبورد تست');
    // The scope is shown as prose, with the protocol id in the tooltip.
    await expect(list).toContainText('خواندن تقویم');
    await expect(list.locator('span[title="calendar.read"]')).toHaveCount(1);
    await expect(list).toContainText('https://app.example/callback');

    // A reload must not resurrect the secret: the server only kept a hash.
    await page.reload();
    await expect(page.getByTestId('oauth-client-list')).toContainText('داشبورد تست');
    await expect(page.getByTestId('oauth-client-secret')).toHaveCount(0);
    await expect(page.locator('section[data-testid="oauth-clients-settings"]')).not.toContainText('ydv_secret_');

    const row = page.getByTestId('oauth-client-list').locator('li').filter({ hasText: 'داشبورد تست' });
    const rowId = (await row.getAttribute('data-testid'))!.replace('oauth-client-row-', '');
    await page.getByTestId(`oauth-client-delete-${rowId}`).click();
    await expect(page.getByTestId('oauth-client-list')).toContainText('هنوز اپی ثبت نشده است.');

    // And the server agrees it is gone.
    const remaining = await request.get(`${API}/integrations/oauth/clients`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await remaining.json()).data).toHaveLength(0);
  });
});