import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * P2.2 — blocked tasks and declining a suggestion with a reason.
 *
 * The product promise: an obstacle is a state to remove, not a failure to
 * report; and saying "not this one" is a normal choice, with or without a
 * reason, that never changes the ranking behind the user's back.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;

async function demoToken(request: APIRequestContext): Promise<string> {
  // `/auth/*` allows 10 requests a minute per IP; a full suite logs in many times, and a
  // 429 here surfaces as `undefined (reading 'access_token')` rather than as a rate limit.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await request.post(`${API}/auth/login`, {
      data: {
        email: process.env.E2E_EMAIL ?? 'demo@yadavar.app',
        password: process.env.E2E_PASSWORD ?? 'Demo12345!',
      },
    });
    if (res.status() === 429) {
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      continue;
    }
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data.access_token;
  }
  throw new Error('login still rate-limited after waiting for the window to reset');
}

async function createBlockedTask(request: APIRequestContext, token: string, title: string) {
  const created = await request.post(`${API}/tasks`, {
    headers: { authorization: `Bearer ${token}` },
    data: { title, user_priority: 'HIGH' },
  });
  expect(created.ok()).toBeTruthy();
  const task = (await created.json()).data;
  const patched = await request.patch(`${API}/tasks/${task.id}`, {
    headers: { authorization: `Bearer ${token}` },
    data: { status: 'BLOCKED' },
  });
  expect(patched.ok()).toBeTruthy();
  return task.id as string;
}


/**
 * The demo account accumulates rejections across runs, and after enough of them the
 * ranking surface has no candidate left to show — which made these tests pass or fail
 * depending on how many times the suite had run before. Seeding a fresh, high-priority
 * READY task guarantees the card has something to work with, which is what the tests
 * are actually about.
 */
async function seedCandidate(request: APIRequestContext, token: string) {
  const created = await request.post(`${API}/tasks`, {
    headers: { authorization: `Bearer ${token}` },
    data: { title: `کاندید ${Date.now()}-${Math.floor(Math.random() * 1e4)}`, user_priority: 'HIGH', status: 'READY' },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
}

test.describe('blocked tasks and declining a suggestion', () => {
  // One login for the whole file: `/auth/*` allows ten requests a minute per IP,
  // and re-logging in per test turned a 429 into a 45s test timeout (the retry
  // waits 61s for the window to reset, which is longer than the default timeout).
  let token: string;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000);
    token = await demoToken(request);
  });

  test('a blocked task is listed as an obstacle, never as something to start', async ({ page, request }) => {
    const title = `مانع تست ${Date.now()}`;
    const taskId = await createBlockedTask(request, token, title);

    await page.goto('/');

    const list = page.getByTestId('blocked-list');
    await expect(list).toBeVisible({ timeout: 20_000 });

    const item = page.getByTestId(`blocked-item-${taskId}`);
    await expect(item).toBeVisible();
    await expect(item).toContainText(title);
    await expect(item).toContainText('مسدود');

    // the whole point: no way to "start" a blocked task from here
    await expect(item.getByRole('button', { name: /^شروع$/ })).toHaveCount(0);
    await expect(item.getByRole('link', { name: /بررسی مانع/ })).toBeVisible();

    // and it must not be in the ready list
    await expect(page.getByTestId('next-action-title')).not.toContainText(title);
  });

  test('declining with a reason is recorded and stays neutral', async ({ page, request }) => {
    await seedCandidate(request, token);
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

    const before = await page.getByTestId('next-action-title').innerText();

    await page.getByTestId('next-action-reject').click();
    await expect(page.getByTestId('reject-reasons')).toBeVisible();

    const responses: number[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/ranking/feedback')) responses.push(response.status());
    });

    await page.getByTestId('reject-reason-NO_TIME').click();

    await expect(page.getByText('باشه، رد شد.')).toBeVisible({ timeout: 15_000 });
    // no warning styling, no alert role — declining is not an error
    await expect(page.locator('[role="alert"]')).toHaveCount(0);

    await expect
      .poll(async () => {
        const title = page.getByTestId('next-action-title');
        if (!(await title.isVisible().catch(() => false))) return 'empty';
        return (await title.innerText()) !== before ? 'moved' : 'same';
      }, { timeout: 15_000 })
      .not.toBe('same');

    expect(responses.every((status) => status < 400)).toBe(true);
  });

  test('declining without a reason is allowed', async ({ page, request }) => {
    await seedCandidate(request, token);
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('next-action-reject').click();
    await page.getByTestId('reject-without-reason').click();

    await expect(page.getByText('باشه، رد شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[role="alert"]')).toHaveCount(0);
  });

  test('all six reasons are offered and translated', async ({ page, request }) => {
    await seedCandidate(request, token);
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('next-action-reject').click();
    const reasons = ['MISFIT', 'NO_TIME', 'LOW_ENERGY', 'BLOCKED', 'PRIORITY_CHANGED', 'CONSCIOUS_CHOICE'];
    for (const reason of reasons) {
      const button = page.getByTestId(`reject-reason-${reason}`);
      await expect(button).toBeVisible();
      const label = (await button.innerText()).trim();
      // a raw code would mean a missing translation
      expect(label).not.toBe(reason);
      expect(label.length).toBeGreaterThan(3);
    }
  });

  test('the blocked list and the reject dialog fit a phone', async ({ page, request }) => {
    await createBlockedTask(request, token, `مانع موبایل ${Date.now()}`);

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(600);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal overflow with the blocked list').toBeLessThanOrEqual(2);

    await page.getByTestId('next-action-reject').click();
    await expect(page.getByTestId('reject-reasons')).toBeVisible();
    const dialogOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(dialogOverflow, 'horizontal overflow with the reject dialog').toBeLessThanOrEqual(2);
  });
});
