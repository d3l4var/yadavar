import { expect, test, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Converse UI contract (A4) — the parts a fallback-only e2e run never reaches.
 *
 * The provider is scripted with `page.route`, so the browser exercises the real
 * component against the exact response shapes `/agent/converse` returns:
 *   * a stored PLAN → the plan card, approve → undo, and the two requests hitting
 *     the right endpoints;
 *   * a TOOLS turn with two proposals → the batch list.
 *
 * Consent is scripted on too: the ask path only posts to `/agent/converse` when
 * the converse consent is on.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eConverse12345!';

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

const baseAnswer = {
  run_id: 'run-1',
  intent: 'MULTI_STEP_PLAN',
  answer: 'این درخواست را به یک برنامهٔ ۲ مرحله‌ای تبدیل کردم.',
  citations: [],
  tool_calls: [],
  sources: [],
  answer_engine: 'template',
  deterministic: true,
  proposal: null,
  turn: { kind: 'single_request', requests: 1, continuation: false, companionship: false },
  proposals: [],
  plan: null,
};

async function openAssistant(page: Page) {
  await page.goto('/today');
  await page.getByTestId('agent-open').click();
  await expect(page.getByTestId('agent-panel')).toBeVisible();
}

test.describe('converse surface (route-scripted)', () => {
  test.describe.configure({ timeout: 60_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-converse',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Converse E2E',
    });
  });

  test('a stored plan offers approve then undo, and calls the plan endpoints', async ({ page }) => {
    await signIn(page, current);
    await page.route('**/api/v1/agent/converse-consent', (route) =>
      route.fulfill({ json: { success: true, data: { enabled: true } } }),
    );
    await page.route('**/api/v1/agent/converse', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            ...baseAnswer,
            mode: 'PLAN',
            plan: { id: 'plan-1', status: 'PENDING', expires_at: new Date(Date.now() + 1_800_000).toISOString(), steps: 2, reads: 1, writes: 1 },
          },
        },
      }),
    );
    let approved = 0;
    let undone = 0;
    await page.route('**/api/v1/agent/plans/plan-1/approve', (route) => {
      approved += 1;
      return route.fulfill({ json: { success: true, data: { plan_id: 'plan-1', status: 'APPROVED', undo_token: 'undo-1' } } });
    });
    await page.route('**/api/v1/agent/plans/plan-1/undo', (route) => {
      undone += 1;
      return route.fulfill({ json: { success: true, data: { plan_id: 'plan-1', status: 'UNDONE' } } });
    });

    await openAssistant(page);
    await page.getByTestId('agent-question').fill('یه برنامه برای فردا بچین');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    await expect(page.getByTestId('agent-converse-plan')).toBeVisible();
    await page.getByTestId('agent-converse-plan-approve').click();
    await expect(page.getByTestId('agent-converse-plan-outcome')).toBeVisible();
    await expect(page.getByTestId('agent-converse-plan-undo')).toBeVisible();

    await page.getByTestId('agent-converse-plan-undo').click();
    await expect(page.getByTestId('agent-converse-plan-outcome')).toContainText('بازگردانده');
    expect(approved).toBe(1);
    expect(undone).toBe(1);
  });

  test('two proposals render as a batch list', async ({ page }) => {
    await signIn(page, current);
    await page.route('**/api/v1/agent/converse-consent', (route) =>
      route.fulfill({ json: { success: true, data: { enabled: true } } }),
    );
    await page.route('**/api/v1/agent/converse', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            ...baseAnswer,
            mode: 'TOOLS',
            intent: 'TOOLS',
            answer: 'دو تغییر آمادهٔ تأیید است.',
            proposals: [
              { id: 'p1', tool: 'tasks.create', summary: 'ساخت کار «خرید شیر»', expires_at: new Date(Date.now() + 900_000).toISOString() },
              { id: 'p2', tool: 'notes.create', summary: 'ساخت یادداشت «فهرست خرید»', expires_at: new Date(Date.now() + 900_000).toISOString() },
            ],
          },
        },
      }),
    );

    await openAssistant(page);
    await page.getByTestId('agent-question').fill('یه کار بساز و یه یادداشت هم بنویس');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const batch = page.getByTestId('agent-proposals');
    await expect(batch).toBeVisible();
    await expect(batch.locator('li')).toHaveCount(2);
  });
});
