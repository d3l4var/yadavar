import { expect, Page, test } from '@playwright/test';

/**
 * Critical MVP journeys (Testing & QA Strategy §7.3, User Flows UJ02/UJ03/UJ05).
 * The session is created once in auth.setup.ts (the auth route is rate limited to
 * 10 requests/minute, so logging in per test would be flaky).
 */

const EMAIL = process.env.E2E_EMAIL ?? 'demo@yadavar.app';

const consoleErrors: string[] = [];

/** The session is created once in e2e/auth.setup.ts and reused here. */
async function open(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
}

test.beforeEach(async ({ page }) => {
  consoleErrors.length = 0;
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));
});

test.afterEach(async () => {
  expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
});

test('UJ01 — logs in with the demo account and lands on Today', async ({ page }) => {
  await open(page);
  await expect(page.getByText('حافظه بیرونی تو')).toBeVisible();
  await expect(page.getByText(EMAIL)).toBeVisible();
});

test('UJ02 — Quick Capture with Ctrl+K creates an INBOX task', async ({ page }) => {
  await open(page);
  // make sure the shell is interactive before sending the global shortcut
  await expect(page.getByText('حافظه بیرونی تو')).toBeVisible();
  await page.locator('body').click({ position: { x: 5, y: 5 } });

  const title = `تست E2E ${Date.now()}`;
  await page.keyboard.press('Control+k');
  const input = page.getByPlaceholder(/هر چیزی در ذهن داری بنویس/);
  await expect(input).toBeVisible({ timeout: 10_000 });
  await input.fill(title);
  await input.press('Enter');
  await expect(input).toBeHidden({ timeout: 10_000 });

  // the new task must show up in the task list
  await page.goto('/tasks');
  const row = page.getByText(title).first();
  await expect(row).toBeVisible({ timeout: 10_000 });
});

test('UJ03 — a task can be opened and started from the list', async ({ page, request }) => {
  // Self-contained: create the task this test needs. The demo account
  // accumulates state across runs, so "the first startable row" is not a stable
  // fixture — after a few runs every early row can be completed or cancelled.
  const login = await request.post('/api/v1/auth/login', {
    data: { email: 'demo@yadavar.app', password: 'Demo12345!' },
  });
  const token = (await login.json()).data.access_token;
  const title = `وظیفه شروع ${Date.now()}`;
  const created = await request.post('/api/v1/tasks', {
    headers: { authorization: `Bearer ${token}` },
    data: { title },
  });
  const taskId = (await created.json()).data.id;

  await open(page);
  await page.goto(`/tasks?task=${taskId}`);

  // the detail drawer exposes the lifecycle actions
  const startButton = page.getByRole('button', { name: /^شروع$/ }).first();
  await expect(startButton).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: /انجام شد/ }).first()).toBeVisible();

  // and the row is reachable from the list itself
  await page.goto('/tasks');
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 10_000 });
});

test('UJ05 — the daily note is reachable and editable', async ({ page }) => {
  await open(page);
  await page.goto('/notes');

  await expect(page.getByText(/یادداشت روزانه/).first()).toBeVisible({ timeout: 10_000 });
  await page.getByText(/یادداشت روزانه/).first().click();
  await expect(page.locator('textarea, [contenteditable="true"]').first()).toBeVisible({ timeout: 10_000 });
});

test('calendar renders the seeded week with at least one block', async ({ page }) => {
  await open(page);
  await page.goto('/calendar');

  await expect(page.getByText(/تقویم با زندگی/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /هفته/ }).first()).toBeVisible();
  // at least one scheduled block renders with a time range
  await expect(page.getByText(/\d{1,2}:\d{2}\s*[–-]/).first()).toBeVisible({ timeout: 10_000 });
});

test('search finds a note and never returns a PRIVATE one', async ({ page }) => {
  await open(page);
  await page.goto('/notes');

  const search = page.getByPlaceholder(/جست/).first();
  await search.fill('آزمون');
  await search.press('Enter'); // search is submit-based, not live
  await expect(page.getByText(/آزمون/).first()).toBeVisible({ timeout: 10_000 });

  // PRIVATE notes must never surface in text search
  await search.fill('خصوصی');
  await search.press('Enter');
  await page.waitForTimeout(1000);
  await expect(page.getByText(/نباید در جست‌وجوی متنی ظاهر شود/)).toHaveCount(0);
});

test('every main route renders without console errors', async ({ page }) => {
  await open(page);
  for (const route of ['/today', '/calendar', '/tasks', '/notes', '/events', '/labels', '/planning', '/settings']) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible({ timeout: 10_000 });
  }
});
