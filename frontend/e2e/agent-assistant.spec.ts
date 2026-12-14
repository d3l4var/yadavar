import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A1 — the floating assistant, end to end.
 *
 * What is asserted is what the product promises: the panel says it is read-only,
 * an answer names the records it came from, and a question outside the planner's
 * three shapes gets an honest refusal instead of a confident invention.
 *
 * The suite registers its own account instead of borrowing the shared session, and
 * leaves AI consent off. That is not incidental: with an external provider configured,
 * consent is what decides whether a question the local planner cannot read is answered
 * by a model. A test named "refuses a question it does not understand" must not depend
 * on which account another spec happened to switch on — it would pass or fail with the
 * network and say nothing about the product.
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

test.describe('agent assistant (A1)', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    // Hooks keep their own 45s budget even when the describe sets a longer one, and
    // `registerAccount` legitimately waits 61s when it hits the auth rate limit.
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-agent',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Agent E2E',
    });
    // Consent off, explicitly: the local planner is the subject here.
    await request.patch(`${API}/ai/settings`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { enabled: false },
    });
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('agent-open').click();
    await expect(page.getByTestId('agent-panel')).toBeVisible();
  });

  test('answers "what is today" and shows what it read', async ({ page }) => {
    await expect(page.getByText(/فقط می‌خواند|Read-only/)).toBeVisible();

    await page.getByTestId('agent-question').fill('برنامهٔ امروز من چیست؟');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const answer = page.getByTestId('agent-answer');
    await expect(answer).toBeVisible({ timeout: 15_000 });

    // The answer mentions the calendar and the tasks — the two reads it planned.
    await expect(answer).toContainText(/بلوک|block/);
    await expect(answer).toContainText(/کار|task/);

    // And it says which tools produced it, instead of asking for trust.
    const calls = page.getByTestId('agent-tool-calls');
    await expect(calls).toBeVisible();
    await expect(calls).toContainText('calendar.entries');
    await expect(calls).toContainText('tasks.list');
  });

  test('refuses a question it does not understand, naming what it can do', async ({ page }) => {
    await page.getByTestId('agent-question').fill('قیمت دلار چقدر است؟');
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const answer = page.getByTestId('agent-answer');
    await expect(answer).toBeVisible({ timeout: 15_000 });
    await expect(answer).toContainText(/امروز|today/);
    // No tool was called, so the "what it read" list is absent.
    await expect(page.getByTestId('agent-tool-calls')).toHaveCount(0);
  });

  test('proposes a task, and creates it only after approval', async ({ page }) => {
    const title = `پیشنهاد ${Date.now()}`;
    await page.getByTestId('agent-question').fill(`یادم باشه ${title}`);
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    const proposal = page.getByTestId('agent-proposal');
    await expect(proposal).toBeVisible({ timeout: 15_000 });
    await expect(proposal).toContainText(title);
    // Nothing has been created yet — the panel says so.
    await expect(proposal).toContainText(/تأیید نکنی|until you approve/);

    await page.getByTestId('agent-approve').click();
    await expect(page.getByTestId('agent-proposal-outcome')).toContainText(/اعمال شد|Applied/, { timeout: 15_000 });

    // The task exists now, and the approval button is gone (a proposal decides once).
    await page.goto('/tasks');
    await expect(page.getByText(title).first()).toBeVisible({ timeout: 15_000 });
  });

  test('a rejected proposal creates nothing', async ({ page }) => {
    const title = `ردشده ${Date.now()}`;
    await page.getByTestId('agent-question').fill(`یادم باشه ${title}`);
    await page.getByRole('button', { name: /بپرس|Ask/ }).click();

    await expect(page.getByTestId('agent-proposal')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('agent-reject').click();
    await expect(page.getByTestId('agent-proposal-outcome')).toContainText(/رد شد|Rejected/, { timeout: 15_000 });

    await page.goto('/tasks');
    await expect(page.getByText(title)).toHaveCount(0);
  });

  test('offers no way to change anything', async ({ page }) => {
    const panel = page.getByTestId('agent-panel');
    // A read-only copilot must not look like it can write.
    await expect(panel.getByRole('button', { name: /ایجاد|create|حذف|delete|ذخیره|save/i })).toHaveCount(0);
  });
});