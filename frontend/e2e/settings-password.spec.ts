import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Change password from Settings › Account.
 *
 * The form validates client-side (length, confirmation), posts to
 * /auth/change-password, keeps this device signed in with the returned token
 * pair, and the server revokes earlier refresh sessions. The old password no
 * longer signs in; the new one does.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2ePassword12345!';
const NEW_PASSWORD = 'E2eNewPassword67890!';

interface Session {
  token: string;
  refreshToken: string;
  user: { email?: string } | null;
}

test.describe('change password from settings', () => {
  test.describe.configure({ timeout: 90_000 });
  let session: Session;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-chpw',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Password E2E',
    });
  });

  async function signIn(page: import('@playwright/test').Page, value: Session) {
    await page.addInitScript((state) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state, version: 0 }));
    }, value);
  }

  test('validates, changes, revokes old sessions and keeps this device signed in', async ({ page, request }) => {
    await signIn(page, session);
    await page.goto('/settings');

    await expect(page.getByTestId('password-card')).toBeVisible({ timeout: 15_000 });

    // Length and confirmation are enforced before anything is sent.
    await page.getByTestId('password-current').fill(PASSWORD);
    await page.getByTestId('password-new').fill('short');
    await page.getByTestId('password-confirm').fill('short');
    await expect(page.getByTestId('password-too-short')).toBeVisible();
    await expect(page.getByTestId('password-save')).toBeDisabled();

    await page.getByTestId('password-new').fill(NEW_PASSWORD);
    await page.getByTestId('password-confirm').fill('something-else');
    await expect(page.getByTestId('password-too-short')).toHaveCount(0);
    await expect(page.getByTestId('password-mismatch')).toBeVisible();
    await expect(page.getByTestId('password-save')).toBeDisabled();

    await page.getByTestId('password-confirm').fill(NEW_PASSWORD);
    await expect(page.getByTestId('password-mismatch')).toHaveCount(0);
    await expect(page.getByTestId('password-save')).toBeEnabled();
    await page.getByTestId('password-save').click();
    await expect(page.getByText('رمز عبور تغییر کرد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('password-current')).toHaveValue('');

    // This device stays signed in with the fresh tokens.
    await page.reload();
    await expect(page.getByTestId('password-card')).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/login/);

    // The server swapped the password: old fails, new works.
    const email = session.user?.email ?? '';
    const oldLogin = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
    expect(oldLogin.status()).toBe(401);
    const newLogin = await request.post(`${API}/auth/login`, { data: { email, password: NEW_PASSWORD } });
    expect(newLogin.status()).toBe(200);

    // The first refresh token (from registration) was revoked by the change.
    const oldRefresh = await request.post(`${API}/auth/refresh`, { data: { refresh_token: session.refreshToken } });
    expect(oldRefresh.status()).toBe(401);

    // A wrong current password is refused with a localised message.
    await page.getByTestId('password-current').fill('not-the-password');
    await page.getByTestId('password-new').fill('AnotherPassword12345!');
    await page.getByTestId('password-confirm').fill('AnotherPassword12345!');
    await page.getByTestId('password-save').click();
    await expect(page.getByText('رمز فعلی درست نیست.')).toBeVisible({ timeout: 15_000 });
  });
});
