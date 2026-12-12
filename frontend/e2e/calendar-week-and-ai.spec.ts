import { expect, test } from '@playwright/test';

/**
 * Week view affordances and the AI page.
 *
 * Three things a user asked for by name:
 *   * a day holding an all-day plan keeps a fixed border in that plan's colour;
 *   * every day in the week is clickable and opens the day view;
 *   * the AI has a place of its own, not just a switch buried in Settings.
 */

const API = `${process.env.BASE_URL ?? 'http://127.0.0.1'}/api/v1`;

/** Local YYYY-MM-DD — `toISOString()` shifts the day in Tehran. */
const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

async function demoAuth(request: import('@playwright/test').APIRequestContext) {
  const login = await request.post(`${API}/auth/login`, {
    data: { email: 'demo@yadavar.app', password: 'Demo12345!' },
  });
  const token = (await login.json())?.data?.access_token;
  return { authorization: `Bearer ${token}` };
}

test('a day with an all-day plan keeps a coloured border, and every day opens the day view', async ({ page, request }) => {
  const auth = await demoAuth(request);
  const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth })).json();
  const calendarId = calendars.data[0].id;

  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
  const end = new Date(start.getTime() + 24 * 3600 * 1000 - 1000);
  const title = `برنامه تمام‌روز ${Date.now()}`;

  // A label with a known colour: the ring must follow the plan's own colour,
  // not the entry-type fallback.
  const label = await request.post(`${API}/labels`, {
    headers: auth,
    data: { name: `رنگ ${Date.now()}`, family: 'CONTEXT', color: '#C0392B' },
  });
  expect(label.ok(), await label.text()).toBeTruthy();
  const labelId = (await label.json()).data.id;

  const created = await request.post(`${API}/calendar/entries`, {
    headers: auth,
    data: {
      calendar_id: calendarId,
      entry_type: 'FIXED_COMMITMENT',
      title,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      all_day: true,
      label_ids: [labelId],
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const entryId = (await created.json()).data.id;

  try {
    await page.goto('/calendar');
    await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');

    const cell = page.getByTestId(`cal-week-day-${dayKey(today)}`);
    await expect(cell).toBeVisible({ timeout: 15_000 });

    // The ring is permanent — the same shape as the "today" ring — and its
    // colour is the plan's own label colour, with no hover involved.
    expect(await cell.getAttribute('data-all-day-color')).toBe('#C0392B');
    const ring = await cell.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(ring).toContain('rgb(192, 57, 43)');
    expect(ring).toContain('2px');

    // Every day in the week is a button that opens the day view.
    const openDay = page.getByTestId(`cal-open-day-${dayKey(today)}`);
    await expect(openDay).toBeVisible();
    await openDay.click();
    await expect(page.getByTestId('cal-view-day')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await request.delete(`${API}/calendar/entries/${entryId}`, { headers: auth });
    await request.delete(`${API}/labels/${labelId}`, { headers: auth });
  }
});

test('the AI has its own page with consent, capabilities and the trail', async ({ page }) => {
  await page.goto('/ai');

  await expect(page.getByRole('heading', { name: /هوش مصنوعی/ }).first()).toBeVisible({ timeout: 15_000 });
  // The consent switch lives here, not only in Settings.
  await expect(page.getByTestId('ai-settings')).toBeVisible();
  // What it does, in the user's words.
  await expect(page.getByText(/خلاصهٔ یادداشت/)).toBeVisible();
  // And the trail of what it has actually seen.
  await expect(page.getByTestId('audit-log-panel')).toBeVisible({ timeout: 15_000 });
});

test('the AI page is reachable from the navigation', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('link', { name: /هوش مصنوعی/ }).first();
  await expect(link).toBeVisible({ timeout: 15_000 });
  await link.click();
  await expect(page).toHaveURL(/\/ai$/);
});

test('a plain day is hoverable and the whole cell opens it', async ({ page }) => {
  await page.goto('/calendar');
  await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');

  // The cell is a target: pointer affordance, keyboard focusable, and the same
  // handler on click and Enter.
  const cells = page.locator('[data-testid^="cal-week-day-"]');
  await expect(cells.first()).toBeVisible({ timeout: 15_000 });
  const cell = cells.first();
  await expect(cell).toHaveAttribute('role', 'button');
  await expect(cell).toHaveAttribute('tabindex', '0');

  const before = await cell.evaluate((element) => getComputedStyle(element).backgroundColor);
  await cell.hover();
  await page.waitForTimeout(250);
  const after = await cell.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(after, 'hover must change the cell surface').not.toBe(before);

  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cal-view-day')).toHaveAttribute('aria-pressed', 'true');
});

test('opening an entry inside a day cell edits it instead of navigating', async ({ page }) => {
  await page.goto('/calendar');
  const chip = page.locator('[data-testid^="cal-week-day-"] button').filter({ hasNotText: /^$/ }).nth(2);
  // Fall back to any entry inside the grid.
  const entry = (await chip.count()) ? chip : page.locator('.week-grid button').nth(1);
  await expect(entry).toBeVisible({ timeout: 15_000 });
  await entry.click();

  // The edit dialog opens; the view does not switch to the day.
  await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');
});
