import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * v0.40 (A) — focus room card on Today (ADR-BD-001).
 *
 * The companion joins through the API, the user joins through the UI, and the
 * room must show the companion's display name — nothing else from their account.
 * Leaving removes the presence immediately (checked from the companion's side).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eFocus12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar.lang', 'fa');
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('focus room (v0.40)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('a user joins from Today, sees a companion, and leaves', async ({ page, request }: { page: Page; request: APIRequestContext }) => {
    test.setTimeout(180_000);
    const room = `e2e-room-${Date.now()}`;
    const me = await registerAccount(request, {
      api: API,
      prefix: 'e2e-focus',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'کاربر تمرکز',
    });
    const companion = await registerAccount(request, {
      api: API,
      prefix: 'e2e-focus-peer',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'همراه آزمایشی',
    });

    const joined = await request.post(`${API}/focus/rooms/${room}/join`, {
      headers: { authorization: `Bearer ${companion.token}` },
      data: { state: 'focusing', minutes: 25 },
    });
    expect(joined.ok()).toBeTruthy();

    await signIn(page, me);
    await page.goto('/');
    await expect(page.getByTestId('focus-card')).toBeVisible();
    await page.getByTestId('focus-code').fill(room);
    await page.getByTestId('focus-join').click();

    await expect(page.getByTestId('focus-room')).toContainText(room);
    await expect(page.getByTestId('focus-participants')).toContainText('همراه آزمایشی');
    await expect(page.getByTestId('focus-participant')).toHaveCount(2);

    await page.getByTestId('focus-leave').click();
    await expect(page.getByTestId('focus-code')).toBeVisible();

    const after = await request.get(`${API}/focus/rooms/${room}`, {
      headers: { authorization: `Bearer ${companion.token}` },
    });
    const body = await after.json();
    expect(body.data.participants).toHaveLength(1);
  });

  test('an invalid room code shows the error', async ({ page, request }: { page: Page; request: APIRequestContext }) => {
    const me = await registerAccount(request, {
      api: API,
      prefix: 'e2e-focus-bad',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
    });
    await signIn(page, me);
    await page.goto('/');
    await page.getByTestId('focus-code').fill('AB');
    await page.getByTestId('focus-join').click();
    await expect(page.getByTestId('focus-error')).toBeVisible();
  });
});
