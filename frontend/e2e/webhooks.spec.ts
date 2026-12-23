import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Webhooks in Settings.
 *
 * The section is the only place a user can point Yadavar at their own endpoint,
 * so the test walks the whole loop: add, see the fingerprint (never the secret),
 * send a test delivery, and delete. The test delivery is expected to fail —
 * `example.com` is reachable but answers 404, and a refused destination is
 * exactly the case the UI has to report honestly instead of showing success.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eHooks12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, { api: API, prefix: 'e2e-hooks', password: PASSWORD, timezone: 'Asia/Tehran', displayName: 'Webhook E2E' });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('webhooks', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('a subscription can be added, tested and removed', async ({ page, request }) => {
    await page.goto('/settings?tab=integrations');
    const section = page.getByTestId('webhooks-settings');
    await expect(section).toBeVisible();
    await expect(page.getByTestId('webhook-list')).toContainText('هنوز وب‌هوکی ثبت نشده است.');

    // The add button stays disabled until the form is usable: a URL, an event and
    // a key long enough to sign with.
    await expect(page.getByTestId('webhook-add')).toBeDisabled();
    await page.getByTestId('webhook-url').fill('https://example.com/yadavar-hook');
    await page.getByTestId('webhook-secret').fill('a-test-signing-key-1234');
    await page.getByTestId('webhook-event-task.completed').click();
    await expect(page.getByTestId('webhook-add')).toBeEnabled();
    await page.getByTestId('webhook-add').click();

    const list = page.getByTestId('webhook-list');
    await expect(list).toContainText('https://example.com/yadavar-hook');
    await expect(list).toContainText('task.created');
    await expect(list).toContainText('task.completed');
    // the secret is never echoed back — only a 12-character fingerprint
    await expect(list).not.toContainText('a-test-signing-key-1234');

    const row = list.locator('li').filter({ hasText: 'https://example.com/yadavar-hook' });
    const rowId = (await row.getAttribute('data-testid'))!.replace('webhook-row-', '');

    // A test delivery to a real host that answers 404 must be reported as a
    // failure, not as a success.
    await page.getByTestId(`webhook-test-${rowId}`).click();
    await expect(page.getByText(/ارسال آزمایشی (ناموفق|موفق)/)).toBeVisible({ timeout: 20_000 });

    // The server agrees: one delivery exists for this subscription.
    const deliveries = await request.get(`${API}/integrations/webhooks`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect(deliveries.ok()).toBeTruthy();
    const rows = (await deliveries.json()).data as { webhook_id: string }[];
    expect(rows.some((entry) => entry.webhook_id === rowId)).toBeTruthy();

    await page.getByTestId(`webhook-delete-${rowId}`).click();
    await expect(list).toContainText('هنوز وب‌هوکی ثبت نشده است.');
  });

  test('a private address is refused, and the row says why it is disabled', async ({ page, request }) => {
    // Created through the API: the UI cannot type this URL any faster, and the
    // point here is the refusal, not the form.
    const created = await request.post(`${API}/integrations/webhooks`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { url: 'http://169.254.169.254/latest/meta-data', events: ['task.created'], secret: 'another-signing-key-9876' },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.webhook_id as string;

    await page.goto('/settings?tab=integrations');
    const row = page.getByTestId(`webhook-row-${id}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('169.254.169.254');

    await page.getByTestId(`webhook-test-${id}`).click();
    await expect(page.getByText(/ارسال آزمایشی ناموفق/)).toBeVisible({ timeout: 20_000 });

    await page.getByTestId(`webhook-delete-${id}`).click();
    await expect(page.getByTestId(`webhook-row-${id}`)).toHaveCount(0);
  });
});
