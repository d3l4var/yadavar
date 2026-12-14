import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * The assistant's run history, from the product.
 *
 * Every run and tool call is written to `agent_runs` / `agent_tool_calls`, and the ledger
 * deliberately stores a digest of each input rather than the input. The panel has to show
 * exactly that much and no more: a history that quietly promised more than it holds would
 * be worse than no history at all.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eRuns12345!';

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

test.describe('agent run history', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-runs',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Runs E2E',
    });
  });

  test('a question leaves a run with its tool call, and the panel shows it', async ({ page, request }) => {
    // Ask once through the API so there is something in the ledger.
    const asked = await request.post(`${API}/agent/ask`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { question: 'برنامهٔ امروز من چیست؟', locale: 'fa' },
    });
    expect(asked.ok(), await asked.text()).toBeTruthy();

    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();

    await page.getByTestId('agent-history-toggle').click();
    const run = page.getByTestId('agent-run').first();
    await expect(run).toBeVisible({ timeout: 20_000 });

    // The tool that was read is named — the same claim the answer makes.
    await expect(run).toContainText('calendar.entries');
  });

  test('an account that never asked is told the ledger is empty', async ({ page }) => {
    const fresh = await registerAccount(page.request, {
      api: API,
      prefix: 'e2e-runsfresh',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
    });

    await signIn(page, fresh);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await page.getByTestId('agent-history-toggle').click();

    await expect(page.getByTestId('agent-history-empty')).toBeVisible({ timeout: 20_000 });
  });

  test('the panel says the ledger keeps digests, not payloads', async ({ page }) => {
    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await page.getByTestId('agent-history-toggle').click();

    await expect(page.getByTestId('agent-history')).toContainText(/اثر انگشت|digest/i);
  });
});
