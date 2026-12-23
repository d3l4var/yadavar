import { expect, test, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * BYOK — the provider section in Settings → AI card.
 *
 * The subject is the form contract: the section exists, the key input is a
 * password field and never pre-filled, the fetch button stays disabled until a
 * URL and a key are typed, and a refused URL shows the server's reason instead
 * of failing silently. The actual provider round trip lives in the backend e2e
 * suite (stub provider on 127.0.0.1); here the browser validates the form.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eProvider12345!';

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

test.describe('AI provider settings (BYOK)', () => {
  test.describe.configure({ timeout: 60_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-byok',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'BYOK E2E',
    });
  });

  test('shows the provider form, keeps the key a password field, and reports a refused URL', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/settings?tab=assistant');

    const section = page.getByTestId('ai-provider-form');
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    await expect(page.getByTestId('ai-provider-source')).toBeVisible();

    const keyInput = page.getByTestId('provider-key');
    await expect(keyInput).toHaveAttribute('type', 'password');
    await expect(keyInput).toHaveValue('');

    const fetchButton = page.getByTestId('provider-models-button');
    await expect(fetchButton).toBeDisabled();

    await page.getByTestId('provider-url').fill('http://api.example.com/v1');
    await keyInput.fill('sk-test-0123456789');
    await expect(fetchButton).toBeEnabled();
    await fetchButton.click();

    const error = page.getByTestId('provider-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText(/https/i);

    // Save stays disabled until a model has been picked from a real list.
    await expect(page.getByTestId('provider-save')).toBeDisabled();
  });
});
