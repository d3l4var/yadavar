import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Multi-day spans and labels — the two things a block or an event needs to be
 * understandable: what it is tagged with, and every day it occupies.
 *
 * Both tests write to the shared demo account, so both clean up through the API
 * in a `finally`, and both sweep what an earlier crashed run may have left
 * behind. A stale multi-day block renders in the day view as «ادامه تا …»
 * instead of a time range, which breaks block-membership.spec.ts — that is
 * exactly how a leftover block from a previous run failed the suite.
 */

const pad = (n: number) => String(n).padStart(2, '0');

const DEMO = { email: 'demo@yadavar.app', password: 'Demo12345!' };
const BLOCK_PREFIX = 'بلوک چندروزه ';
const EVENT_PREFIX = 'رویداد ';

async function demoAuth(request: APIRequestContext) {
  const login = await request.post('/api/v1/auth/login', { data: DEMO });
  const token = (await login.json())?.data?.access_token;
  return token ? { authorization: `Bearer ${token}` } : null;
}

/** Deletes every calendar entry whose title matches the predicate. */
async function deleteEntries(request: APIRequestContext, matches: (title: string) => boolean) {
  const auth = await demoAuth(request);
  if (!auth) return;
  const from = new Date(Date.now() - 30 * 864e5).toISOString();
  const to = new Date(Date.now() + 60 * 864e5).toISOString();
  const list = await request.get(`/api/v1/calendar/entries?start_date=${from}&end_date=${to}&limit=100`, { headers: auth });
  const entries: Array<{ id: string; title?: string }> = (await list.json())?.data ?? [];
  for (const entry of entries.filter((e) => matches(e.title ?? ''))) {
    await request.delete(`/api/v1/calendar/entries/${entry.id}`, { headers: auth });
  }
}

/** Deletes every event whose title matches the predicate. */
async function deleteEvents(request: APIRequestContext, matches: (title: string) => boolean) {
  const auth = await demoAuth(request);
  if (!auth) return;
  const list = await request.get('/api/v1/events?limit=100', { headers: auth });
  const events: Array<{ id: string; title?: string }> = (await list.json())?.data ?? [];
  for (const event of events.filter((e) => matches(e.title ?? ''))) {
    await request.delete(`/api/v1/events/${event.id}`, { headers: auth });
  }
}

const localInput = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * A three-day window that lies entirely inside the current Persian week
 * (Saturday..Friday): Monday 09:00 → Wednesday 18:00.
 *
 * A block that starts *today* spans more than one column only if today is not
 * the last day of the week. On a Friday the week view has a single column left,
 * so "shows on every day it covers" failed every Friday — the test built its
 * fixture around `now` without asking what day `now` is.
 */
function weekWindow(): { start: Date; end: Date } {
  const start = new Date();
  start.setHours(9, 0, 0, 0);
  const daysSinceSaturday = (start.getDay() + 1) % 7; // Sat=0 … Fri=6
  start.setDate(start.getDate() - daysSinceSaturday + 2); // Monday of this week
  const end = new Date(start);
  end.setDate(end.getDate() + 2); // Wednesday
  end.setHours(18, 0, 0, 0);
  return { start, end };
}

test('a multi-day block shows on every day it covers and keeps its labels', async ({ page, request }) => {
  const title = `${BLOCK_PREFIX}${Date.now()}`;
  // Remove anything a previous run left behind before asserting on the day view.
  await deleteEntries(request, (t) => t.startsWith(BLOCK_PREFIX));

  try {
    const { start, end } = weekWindow();

    await page.goto('/calendar');
    await expect(page.getByRole('button', { name: /هفته/ })).toBeVisible();

    await page.getByRole('button', { name: /^بلوک$/ }).click();
    await page.getByLabel('عنوان').fill(title);
    await page.locator('input[type="datetime-local"]').first().fill(localInput(start));
    await page.locator('input[type="datetime-local"]').nth(1).fill(localInput(end));

    // pick the first two labels offered by the picker
    const labelButtons = page.locator('[data-testid^="label-"]');
    await expect(labelButtons.first()).toBeVisible({ timeout: 15_000 });
    const labelCount = await labelButtons.count();
    await labelButtons.nth(0).click();
    if (labelCount > 1) await labelButtons.nth(1).click();

    await page.getByRole('button', { name: 'ثبت', exact: true }).click();
    await expect(page.getByText('بلوک تقویم ساخته شد', { exact: false })).toBeVisible({ timeout: 15_000 });

    // the same block must render in more than one day column
    const chips = page.getByText(title, { exact: true });
    await expect(chips.first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => chips.count(), { timeout: 15_000 }).toBeGreaterThan(1);

    // and it must carry its labels
    await expect(page.getByText('چندروزه').first()).toBeVisible();

    // open it again: its page shows the saved labels, and Edit brings the
    // picker back with them already pressed
    await chips.first().click();
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('entry-labels').locator('span.inline-flex').first()).toBeVisible();
    await page.getByTestId('entry-edit').click();
    const pressed = page.locator('[data-testid^="label-"][aria-pressed="true"]');
    await expect.poll(async () => pressed.count()).toBeGreaterThan(0);

    // clean up through the UI
    await page.getByRole('button', { name: 'انصراف' }).first().click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTestId('entry-delete').click();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0, { timeout: 15_000 });
  } finally {
    // The UI delete is best-effort; this one is not. A block left behind breaks
    // the day-view time assertions in block-membership.spec.ts.
    await deleteEntries(request, (t) => t === title);
  }
});

test('an event can be edited and re-labelled', async ({ page, request }) => {
  const title = `${EVENT_PREFIX}${Date.now()}`;
  const edited = `${title} ویرایش‌شده`;
  await deleteEvents(request, (t) => t.startsWith(EVENT_PREFIX));

  try {
    await page.goto('/events');
    await page.getByRole('button', { name: /^رویداد$/ }).first().click();
    await page.getByLabel('عنوان').fill(title);

    const labelButtons = page.locator('[data-testid^="label-"]');
    if (await labelButtons.count()) await labelButtons.nth(0).click();

    await page.getByRole('button', { name: 'ثبت', exact: true }).click();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

    // the row opens the event's own page; editing is an action on that page.
    // Open *this* event's row, not whichever row happens to be first: the demo
    // account accumulates events, and an old one can point at a deleted block.
    await page.locator('li', { hasText: title }).locator('[data-testid^="event-open-"]').first().click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('event-edit-page').click();
    await expect(page.getByText('ویرایش رویداد')).toBeVisible();

    await page.getByLabel('عنوان').fill(edited);
    await page.getByLabel('مکان').fill('سالن جلسات');
    await page.getByRole('button', { name: 'ذخیره', exact: true }).click();

    await expect(page.getByText(edited, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('سالن جلسات').first()).toBeVisible();
  } finally {
    await deleteEvents(request, (t) => t === title || t === edited);
  }
});


test('the edit modal does not steal focus back to the title while the user is typing', async ({ page, request }) => {
  // The Modal focuses [data-autofocus] on a 30ms timer. Under CI load that timer
  // fired between the two fills, so «سالن جلسات» was typed into the title input
  // (PATCH title = "<edited>سالن جلسات", location = null). The timer must stand
  // down when focus is already inside the panel.
  const title = `${EVENT_PREFIX}focus-${Date.now()}`;
  const edited = `${title} ویرایش‌شده`;
  await deleteEvents(request, (t) => t.startsWith(EVENT_PREFIX));
  const auth = await demoAuth(request);
  expect(auth).not.toBeNull();
  const created = await request.post('/api/v1/events', {
    headers: auth!,
    data: {
      title,
      event_type: 'MEETING',
      commitment_status: 'TENTATIVE',
      start_at: new Date(Date.now() + 3600e3).toISOString(),
      end_at: new Date(Date.now() + 7200e3).toISOString(),
    },
  });
  expect(created.ok()).toBe(true);

  try {
    await page.clock.install();
    await page.goto('/events');
    await page.locator('li', { hasText: title }).locator('[data-testid^="event-open-"]').first().click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 15_000 });

    // Freeze the clock only around the modal: React Query notifies through
    // setTimeout, so the list above could not load with time paused.
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 1000);
    await page.getByTestId('event-edit-page').click();
    await expect(page.getByText('ویرایش رویداد')).toBeVisible();

    await page.getByLabel('عنوان').fill(edited);
    await page.getByLabel('مکان').fill('سالن جلسات');
    await page.clock.runFor(200); // the 30ms autofocus timer fires now

    await expect(page.getByLabel('مکان')).toBeFocused();
    await expect(page.getByLabel('عنوان')).toHaveValue(edited);
    await page.clock.resume();

    await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
    await expect(page.getByText(edited, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('سالن جلسات').first()).toBeVisible();
  } finally {
    await deleteEvents(request, (t) => t === title || t === edited);
  }
});
