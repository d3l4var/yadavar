import { expect, Page, test, type APIRequestContext } from '@playwright/test';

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

/**
 * Log in as the demo account, waiting out the auth rate limit.
 *
 * `/auth/*` allows 10 requests per minute per IP. A full suite logs in many times — once
 * per spec that needs a token — and once the window is exhausted the response carries no
 * `data`, so the failure surfaces as `Cannot read properties of undefined (reading
 * 'access_token')`: a TypeError that looks like a broken helper and is really a 429.
 */
const cachedToken: { value?: string } = {};
export async function demoLogin(request: APIRequestContext): Promise<string> {
  // One login per spec file: `/auth/*` allows 10 requests a minute per IP, and a suite
  // that logs in per test spends its budget on tokens instead of on assertions.
  if (cachedToken.value) return cachedToken.value;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await request.post(`${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1/auth/login`, {
      data: { email: process.env.E2E_EMAIL ?? 'demo@yadavar.app', password: process.env.E2E_PASSWORD ?? 'Demo12345!' },
    });
    if (res.status() === 429) {
      // Waiting out the window costs 61s, which does not fit a default 45s test budget —
      // the tests that use this raise their own timeout.
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      continue;
    }
    expect(res.ok(), await res.text()).toBeTruthy();
    cachedToken.value = (await res.json()).data.access_token as string;
    return cachedToken.value;
  }
  throw new Error('login still rate-limited after waiting for the window to reset');
}

test('UJ03 — a task can be opened and started from the list', async ({ page, request }) => {
  // A rate-limited login waits 61s; the default 45s budget would fail the test for
  // waiting rather than for anything the product did.
  test.setTimeout(180_000);
  // Self-contained: create the task this test needs. The demo account
  // accumulates state across runs, so "the first startable row" is not a stable
  // fixture — after a few runs every early row can be completed or cancelled.
  const token = await demoLogin(request);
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

test('UJ05 — the daily note is reachable and editable', async ({ page, request }) => {
  test.setTimeout(180_000);
  // Self-contained: the notes list hides archived notes, and the demo account's
  // seeded notes can be archived by ordinary use. `GET /notes/daily/:date` returns
  // today's note or creates it, so the journey does not depend on ambient data.
  const token = await demoLogin(request);
  const today = new Date().toISOString().slice(0, 10);
  await request.get(`/api/v1/notes/daily/${today}`, { headers: { authorization: `Bearer ${token}` } });

  await open(page);
  await page.goto('/notes');

  await expect(page.getByText(/یادداشت روزانه/).first()).toBeVisible({ timeout: 10_000 });
  await page.getByText(/یادداشت روزانه/).first().click();
  await expect(page.locator('textarea, [contenteditable="true"]').first()).toBeVisible({ timeout: 10_000 });
});

test('calendar renders the week with a timed block', async ({ page, request }) => {
  // Self-contained: the seed only creates blocks for the day it ran, so "the
  // seeded week" is empty from the next day on. Create one block that covers
  // now, assert it renders with a time range, and remove it.
  const token = await demoLogin(request);
  const auth = { authorization: `Bearer ${token}` };
  const calendars = await (await request.get('/api/v1/calendar/calendars', { headers: auth })).json();
  const created = await request.post('/api/v1/calendar/entries', {
    headers: auth,
    data: {
      calendar_id: calendars.data[0].id,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: `بلوک هفته ${Date.now()}`,
      start_at: new Date(Date.now() - 30 * 60_000).toISOString(),
      end_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const entryId = (await created.json()).data.id as string;

  try {
    await open(page);
    await page.goto('/calendar');

    await expect(page.getByText(/تقویم با زندگی/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /هفته/ }).first()).toBeVisible();
    // the block renders with a concrete time range
    await expect(page.getByTestId(`cal-entry-${entryId}`).first()).toContainText(/\d{1,2}:\d{2}\s*[–-]/, {
      timeout: 15_000,
    });
  } finally {
    await request.delete(`/api/v1/calendar/entries/${entryId}`, { headers: auth });
  }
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
  // Record which URL answered 429: "a console error said 429" is a symptom, and
  // guessing the route from it costs a CI round trip every time.
  const throttled: string[] = [];
  page.on('response', (response) => {
    if (response.status() === 429) throttled.push(`${response.request().method()} ${response.url()}`);
  });

  for (const route of ['/today', '/calendar', '/tasks', '/notes', '/events', '/labels', '/planning', '/settings']) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible({ timeout: 10_000 });
  }
  expect(throttled, `throttled requests: ${throttled.join(', ')}`).toEqual([]);
});