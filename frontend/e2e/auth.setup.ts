import { expect, test as setup } from '@playwright/test';

/**
 * Logs in once and stores the session for every other test.
 *
 * Logging in per test would burn the API's auth rate limit (10/min per
 * IP+account, API Spec §17) and make the suite flaky.
 */
const authFile = 'e2e/.auth/user.json';

setup('authenticate as the demo user', async ({ page }) => {
  const email = process.env.E2E_EMAIL ?? 'demo@yadavar.app';
  const password = process.env.E2E_PASSWORD ?? 'Demo12345!';

  // Pin the UI language: the app resolves localStorage → user preference →
  // navigator.language, and the demo account may have been left in another
  // language by a previous run.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('yadavar.lang', 'fa');
    } catch {
      /* storage unavailable */
    }
  });

  await page.goto('/login');
  await page.getByLabel(/ایمیل/i).fill(email);
  await page.getByLabel(/رمز عبور/i).fill(password);
  await page.getByRole('button', { name: 'ورود' }).click();

  await expect(page).toHaveURL(/\/($|today)/, { timeout: 20_000 });
  await expect(page.getByText('حافظه بیرونی تو')).toBeVisible({ timeout: 20_000 });

  await page.context().storageState({ path: authFile });
});
