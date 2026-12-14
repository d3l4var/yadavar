import { expect, test } from '@playwright/test';

/**
 * Sign-up from the product, not from curl.
 *
 * `POST /auth/register` existed from the start and no page called it: the only way into
 * the app was the demo account. This is the test that would have caught it — a new user
 * arrives with no account and must be able to make one, land signed in, and see their
 * own empty day rather than someone else's data.
 */

test.describe('sign up', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('a new user can create an account and lands signed in', async ({ page }) => {
    const email = `signup-${Date.now()}@yadavar.test`;

    await page.goto('/login');
    await expect(page.getByTestId('auth-tab-login')).toHaveAttribute('aria-selected', 'true');

    await page.getByTestId('auth-tab-register').click();
    await expect(page.getByTestId('auth-tab-register')).toHaveAttribute('aria-selected', 'true');

    // The demo credentials must not follow the user into the sign-up form.
    await expect(page.getByTestId('auth-email')).toHaveValue('');

    await page.getByTestId('auth-display-name').fill('کاربر تازه');
    await page.getByTestId('auth-email').fill(email);
    await page.getByTestId('auth-password').fill('NewUser12345!');
    await page.getByTestId('auth-submit').click();

    // Signed in: the shell appears, and it is this account's day, not the demo one.
    await expect(page.getByRole('navigation', { name: /ناوبری|navigation/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByTestId('auth-error')).toHaveCount(0);
  });

  test('a short password is refused with a message, not a silent failure', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('auth-tab-register').click();

    await page.getByTestId('auth-email').fill(`short-${Date.now()}@yadavar.test`);
    await page.getByTestId('auth-password').fill('123');
    await page.getByTestId('auth-submit').click();

    // Either the browser's minLength stops it or the server's validation does; both must
    // leave the user on the form with an explanation.
    await expect(page.getByTestId('auth-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('navigation', { name: /ناوبری|navigation/i })).toHaveCount(0);
  });

  test('an existing email is refused, and the form says so', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('auth-tab-register').click();

    await page.getByTestId('auth-email').fill('demo@yadavar.app');
    await page.getByTestId('auth-password').fill('AnotherPass12345!');
    await page.getByTestId('auth-submit').click();

    await expect(page.getByTestId('auth-error')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('navigation', { name: /ناوبری|navigation/i })).toHaveCount(0);
  });

  test('switching back to sign-in restores the demo credentials', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('auth-tab-register').click();
    await expect(page.getByTestId('auth-email')).toHaveValue('');

    await page.getByTestId('auth-tab-login').click();
    await expect(page.getByTestId('auth-email')).toHaveValue('demo@yadavar.app');
    await expect(page.getByTestId('auth-display-name')).toHaveCount(0);
  });
});
