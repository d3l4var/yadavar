import { expect, test, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Converse — companionship turn → "save as note" on the user's click.
 *
 * The assistant is asked something with no request and a feeling in it; the
 * answer carries `turn.companionship`, the panel offers the save button, and
 * nothing is written until the button is pressed (the backend e2e suite proves
 * the endpoint and the PRIVATE note).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eTurn12345!';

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

test.describe('agent companionship → note capture', () => {
  test.describe.configure({ timeout: 90_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-turn',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Turn E2E',
    });
  });

  test('offers the save button only for a companionship turn and saves on click', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-panel')).toBeVisible();

    // A plain request has no save button.
    await page.getByTestId('agent-question').fill('کارهای امروز را نشان بده');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();
    await expect(page.getByTestId('agent-answer')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('agent-capture-note')).toHaveCount(0);

    // A feeling with no request is a companionship turn.
    await page.getByTestId('agent-question').fill('امروز حالم خیلی گرفته');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();
    await expect(page.getByTestId('agent-capture-button')).toBeVisible({ timeout: 25_000 });
    await page.getByTestId('agent-capture-button').click();
    await expect(page.getByTestId('agent-capture-done')).toBeVisible({ timeout: 15_000 });
  });
});
