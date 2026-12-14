import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Reminders in the product.
 *
 * The notifications service has been complete for a while -- four types, a scheduler, a
 * dispatcher that flips PENDING to SENT when the time comes -- and no page ever showed
 * one. This suite is the door: a due reminder appears in the bell, can be read, and can
 * be dismissed without being deleted.
 *
 * `SENT` is produced here by asking the API to mark the row, because waiting for the
 * 30-second dispatcher would make the test slow and no more truthful: the state the UI
 * reads is the same either way.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eNotify12345!';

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

async function deliver(request: APIRequestContext, token: string, title: string): Promise<string> {
  const created = await request.post(`${API}/notifications`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      notification_type: 'TIME_BASED',
      title,
      body: `${title} — متن`,
      scheduled_at: new Date().toISOString(),
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const id = (await created.json()).data.id;

  // The dispatcher would do this within 30s; the UI only ever sees the result.
  const sent = await request.patch(`${API}/notifications/${id}`, {
    headers: { authorization: `Bearer ${token}` },
    data: { status: 'SENT' },
  });
  expect(sent.ok(), await sent.text()).toBeTruthy();
  return id;
}

test.describe('reminders', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-notify',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Notify E2E',
    });
  });

  test('a due reminder appears in the bell, and reading it clears the count', async ({ page, request }) => {
    await deliver(request, current.token, 'زنگ آزمون');

    await signIn(page, current);
    await page.goto('/today');

    const bell = page.getByTestId('notification-bell');
    await expect(bell).toBeVisible();
    await expect(page.getByTestId('notification-count')).toHaveText('1', { timeout: 20_000 });

    await bell.click();
    const panel = page.getByTestId('notification-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('زنگ آزمون');

    await panel.getByTestId('notification-read').first().click();

    // Read means gone from the bell: a reminder you have acknowledged must not keep
    // asking. The row itself survives with status READ.
    await expect(page.getByTestId('notification-count')).toHaveCount(0, { timeout: 20_000 });

    const list = await request.get(`${API}/notifications?status=READ`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await list.json()).data.map((row: { title: string }) => row.title)).toContain('زنگ آزمون');
  });

  test('dismissing keeps the row, and says so in the panel', async ({ page, request }) => {
    await deliver(request, current.token, 'زنگ ردشدنی');

    await signIn(page, current);
    await page.goto('/today');
    await page.getByTestId('notification-bell').click();

    const panel = page.getByTestId('notification-panel');
    await expect(panel).toContainText('زنگ ردشدنی');
    await panel.getByTestId('notification-dismiss').first().click();

    await expect(panel).not.toContainText('زنگ ردشدنی', { timeout: 20_000 });

    // "I saw it and said no" must remain distinguishable from "it never arrived".
    const dismissed = await request.get(`${API}/notifications?status=DISMISSED`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await dismissed.json()).data.map((row: { title: string }) => row.title)).toContain('زنگ ردشدنی');
  });

  test('an account with nothing due is told so, not shown an empty box', async ({ page }) => {
    const quiet = await registerAccount(page.request, {
      api: API,
      prefix: 'e2e-quiet',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
    });
    await signIn(page, quiet);
    await page.goto('/today');

    await page.getByTestId('notification-bell').click();
    await expect(page.getByTestId('notification-empty')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('notification-count')).toHaveCount(0);
  });
});
