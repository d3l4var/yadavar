import { expect, test, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A5.4 — scheduling a plan from the plan card (route-scripted).
 *
 * The plan card offers a time picker and a "schedule run" button. With the
 * provider stubbed:
 *   * a good schedule posts `scheduled_for` as an ISO instant and shows the
 *     confirmation;
 *   * a 403 ENTITLEMENT_REQUIRED shows the capability message instead of a
 *     generic failure.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eSched12345!';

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

const planResult = {
  conversation_id: '11111111-1111-4111-8111-111111111111',
  intent: 'MULTI_STEP_PLAN',
  plan: { steps: [{ tool: 'tasks.create', why: 'ساخت کار', kind: 'write' }] },
  plan_id: '22222222-2222-4222-8222-222222222222',
  expires_at: new Date(Date.now() + 1_800_000).toISOString(),
  answer: 'یک قدم برای ساخت کار.',
  answer_engine: 'llm',
  model: 'stub-model',
};

test.describe('plan schedule surface (route-scripted)', () => {
  test.describe.configure({ timeout: 60_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-sched',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Sched E2E',
    });
  });

  async function openPlanCard(page: Page) {
    await signIn(page, current);
    await page.route('**/api/v1/agent/converse-consent', (route) =>
      route.fulfill({ json: { success: true, data: { enabled: true } } }),
    );
    await page.route('**/api/v1/agent/plans', (route) =>
      route.request().method() === 'POST' ? route.fulfill({ json: { success: true, data: planResult } }) : route.continue(),
    );
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await page.getByTestId('agent-mode-plan').click();
    await page.getByTestId('agent-question').fill('برای فردا یه کار بساز');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();
    await expect(page.getByTestId('agent-plan-card')).toBeVisible();
  }

  test('posts the chosen time and shows the confirmation', async ({ page }) => {
    let sent = '';
    await page.route('**/api/v1/agent/plans/22222222-2222-4222-8222-222222222222/schedule', (route) => {
      sent = (route.request().postDataJSON() as { scheduled_for: string }).scheduled_for;
      return route.fulfill({
        json: {
          success: true,
          data: { id: planResult.plan_id, status: 'SCHEDULED', scheduled_for: sent },
        },
      });
    });
    await openPlanCard(page);

    await page.getByTestId('agent-plan-schedule-at').fill('2026-12-24T10:30');
    await expect(page.getByTestId('agent-plan-schedule')).toBeEnabled();
    await page.getByTestId('agent-plan-schedule').click();

    await expect(page.getByTestId('agent-plan-schedule-outcome')).toContainText('زمان‌بندی شد');
    expect(new Date(sent).toISOString()).toBe(sent);
  });

  test('shows the capability message when the server answers 403 ENTITLEMENT_REQUIRED', async ({ page }) => {
    await page.route('**/api/v1/agent/plans/22222222-2222-4222-8222-222222222222/schedule', (route) =>
      route.fulfill({
        status: 403,
        json: {
          success: false,
          error: {
            code: 'ENTITLEMENT_REQUIRED',
            message: 'Scheduled execution needs the background-execution capability',
            details: { capability: 'BACKGROUND_EXECUTION', plan_code: 'FREE' },
          },
        },
      }),
    );
    await openPlanCard(page);

    await page.getByTestId('agent-plan-schedule-at').fill('2026-12-24T10:30');
    await page.getByTestId('agent-plan-schedule').click();

    await expect(page.getByTestId('agent-plan-schedule-outcome')).toContainText('STANDARD');
  });
});
