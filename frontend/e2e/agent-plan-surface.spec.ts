import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * AX-4 / AX-5 — the consent switch and the two modes it unlocks.
 *
 * The subject here is the gate, not the model: without the separate
 * `agent.converse` consent the assistant must offer one form and nothing else;
 * with it, the Settings switch writes the consent the server reads and the
 * panel gains the plan and conditional modes.
 *
 * The plan mode one asserts what the API can promise without a provider: the
 * plan endpoint always answers, and an approve/reject card appears only when
 * the server actually stored a plan (CI has no LLM key; the container does, so
 * both branches are exercised somewhere).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eAgent12345!';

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

test.describe('agent plan and react surface (AX-4/AX-5)', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-ax',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'AX E2E',
    });
  });

  test('offers only the ask form until the converse consent exists', async ({ page, request }) => {
    await request.post(`${API}/agent/converse-consent`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { enabled: false },
    });
    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-panel')).toBeVisible();
    await expect(page.getByTestId('agent-modes')).toHaveCount(0);
  });

  test('the Settings switch grants agent.converse and the plan and react modes appear', async ({ page, request }) => {
    await signIn(page, current);
    await page.goto('/settings?tab=assistant');

    const aiConsent = page.getByTestId('ai-consent');
    if (!(await aiConsent.isChecked())) await aiConsent.check();

    const converse = page.getByTestId('ai-converse-switch');
    await expect(converse).toBeEnabled();
    await expect(converse).toHaveAttribute('aria-checked', 'false');
    await converse.click();
    await expect(converse).toHaveAttribute('aria-checked', 'true');

    const status = await request.get(`${API}/agent/converse-consent`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await status.json()).data.enabled).toBe(true);

    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-modes')).toBeVisible();
    await page.getByTestId('agent-mode-react').click();
    await page.getByTestId('agent-question').fill('اگر کاری عقب افتاده بگو');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();
    await expect(page.getByTestId('agent-react')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('agent-react-meta')).toContainText(/ابزار|tool/i);
  });

  test('plan mode renders the server answer, and a card only when a plan exists', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-modes')).toBeVisible();
    await page.getByTestId('agent-mode-plan').click();
    await page.getByTestId('agent-question').fill('کارهای عقب‌افتاده را برنامه‌ریزی کن');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const plan = page.getByTestId('agent-plan');
    await expect(plan).toBeVisible({ timeout: 25_000 });
    if (await page.getByTestId('agent-plan-card').count()) {
      await expect(page.getByTestId('agent-plan-approve')).toBeVisible();
      await expect(page.getByTestId('agent-plan-reject')).toBeVisible();
    } else {
      await expect(plan).not.toBeEmpty();
    }
  });
});
