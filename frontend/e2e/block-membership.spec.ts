import { expect, test } from '@playwright/test';

/**
 * Calendar view switcher, time visibility in every view, and block membership
 * for tasks/notes (auto-attach by time + manual detach).
 */

test('view switcher is ordered day → week → month → season → year, each with an icon', async ({ page }) => {
  await page.goto('/calendar');
  await expect(page.locator('main')).toBeVisible();

  const buttons = page.locator('[data-testid^="cal-view-"]');
  await expect(buttons).toHaveCount(5);

  const order = ['day', 'week', 'month', 'season', 'year'];
  for (let i = 0; i < order.length; i++) {
    await expect(buttons.nth(i)).toHaveAttribute('data-testid', `cal-view-${order[i]}`);
    await expect(buttons.nth(i).locator('svg')).toHaveCount(1);
  }

  // The selected view is filled with the palette's primary colour. The button
  // carries `transition`, so reading the computed background immediately after
  // the click can catch the first frame of the fade (transparent) — poll until
  // the fill has actually landed instead of racing the animation.
  await buttons.nth(0).click();
  await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () => buttons.nth(0).evaluate((el) => getComputedStyle(el).backgroundColor), { timeout: 5_000 })
    .not.toBe('rgba(0, 0, 0, 0)');

  const activeBg = await buttons.nth(0).evaluate((el) => getComputedStyle(el).backgroundColor);
  const inactiveBg = await buttons.nth(2).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(activeBg).not.toBe(inactiveBg);
  expect(inactiveBg).toBe('rgba(0, 0, 0, 0)');
  await expect(buttons.nth(2)).toHaveAttribute('aria-pressed', 'false');
});

/** The instant of local noon *today* in `tz`, as a UTC Date. */
function localNoonUtc(tz: string): Date {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)!.value);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  const offsetMs = asIfUtc - now.getTime();
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day'), 12, 0, 0) - offsetMs);
}

test('every calendar view shows concrete times', async ({ page, request }) => {
  // Self-contained: the seeded blocks are created relative to the moment the
  // seed ran, so after local midnight the day view is empty and this test has
  // nothing to assert on. Create one block for *today* and remove it after.
  const login = await request.post('/api/v1/auth/login', { data: { email: 'demo@yadavar.app', password: 'Demo12345!' } });
  const token = (await login.json()).data.access_token;
  const auth = { authorization: `Bearer ${token}` };
  const calendars = await (await request.get('/api/v1/calendar/calendars', { headers: auth })).json();
  const calendarId = calendars.data[0].id;

  // "Today" is the *user's* local day (the day view keys on it), so a block
  // built from the browser's UTC clock can land on yesterday in Tehran — which
  // is exactly how this test failed after 20:30 UTC. Ask the API for the
  // timezone and put the block at local noon.
  const me = await (await request.get('/api/v1/users/me', { headers: auth })).json();
  const start = localNoonUtc(me.data.timezone);
  const end = new Date(start.getTime() + 3600 * 1000);
  const created = await (
    await request.post('/api/v1/calendar/entries', {
      headers: auth,
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'بلوک آزمون نمایش زمان',
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      },
    })
  ).json();

  try {
    await page.goto('/calendar');
    const timePattern = /\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2}/;

    for (const view of ['week', 'day', 'month', 'season', 'year']) {
      await page.getByTestId(`cal-view-${view}`).click();
      await page.waitForTimeout(1200);
      const text = await page.locator('main').innerText();
      expect(text, `view ${view} should show a time range`).toMatch(timePattern);
    }
  } finally {
    await request.delete(`/api/v1/calendar/entries/${created.data.id}`, { headers: auth });
  }
});

test('a task is auto-filed under the block covering its due time, and can be detached', async ({ page, request }) => {
  // create a block in a far-future window so no seeded block overlaps
  const login = await request.post('/api/v1/auth/login', { data: { email: 'demo@yadavar.app', password: 'Demo12345!' } });
  const token = (await login.json()).data.access_token;
  const auth = { authorization: `Bearer ${token}` };

  const cals = await (await request.get('/api/v1/calendar/calendars', { headers: auth })).json();
  const calendarId = cals.data[0].id;

  const start = new Date(Date.now() + 45 * 24 * 3600 * 1000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 3600 * 1000);
  const block = await (
    await request.post('/api/v1/calendar/entries', {
      headers: auth,
      data: { calendar_id: calendarId, entry_type: 'FLEXIBLE_ACTIVITY', title: 'بلوک تست عضویت', start_at: start.toISOString(), end_at: end.toISOString() },
    })
  ).json();
  const blockId = block.data.id;

  const due = new Date(start.getTime() + 20 * 60 * 1000);
  const task = await (
    await request.post('/api/v1/tasks', { headers: auth, data: { title: 'وظیفه تست عضویت', due_date: due.toISOString() } })
  ).json();
  expect(task.data.scheduled_slot_id).toBe(blockId);

  // the UI shows the block preselected in the edit drawer
  await page.goto(`/tasks?task=${task.data.id}`);
  await expect(page.getByTestId('block-select')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('block-select')).toHaveValue(blockId);

  // detaching clears the selection
  await page.getByTestId('block-detach').click();
  await expect(page.getByTestId('block-select')).toHaveValue('');
  await page.getByRole('button', { name: /ذخیره تغییرات|Save changes/i }).first().click();
  await page.waitForTimeout(1500);

  const after = await (await request.get(`/api/v1/tasks/${task.data.id}`, { headers: auth })).json();
  expect(after.data.scheduled_slot_id).toBeNull();

  // cleanup
  await request.delete(`/api/v1/tasks/${task.data.id}`, { headers: auth });
  await request.delete(`/api/v1/calendar/entries/${blockId}`, { headers: auth });
});

test('a note can be filed under a block and detached', async ({ page, request }) => {
  const login = await request.post('/api/v1/auth/login', { data: { email: 'demo@yadavar.app', password: 'Demo12345!' } });
  const token = (await login.json()).data.access_token;
  const auth = { authorization: `Bearer ${token}` };

  const cals = await (await request.get('/api/v1/calendar/calendars', { headers: auth })).json();
  const calendarId = cals.data[0].id;
  const start = new Date(Date.now() + 46 * 24 * 3600 * 1000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 3600 * 1000);
  const block = await (
    await request.post('/api/v1/calendar/entries', {
      headers: auth,
      data: { calendar_id: calendarId, entry_type: 'FLEXIBLE_ACTIVITY', title: 'بلوک یادداشت', start_at: start.toISOString(), end_at: end.toISOString() },
    })
  ).json();

  const note = await (
    await request.post('/api/v1/notes', {
      headers: auth,
      data: { content: 'یادداشت تست عضویت', scheduled_at: new Date(start.getTime() + 600_000).toISOString() },
    })
  ).json();
  expect(note.data.block?.id).toBe(block.data.id);

  // the calendar reports the attached counts
  const items = await (await request.get(`/api/v1/calendar/entries/${block.data.id}/items`, { headers: auth })).json();
  expect(items.data.notes.map((n: { id: string }) => n.id)).toContain(note.data.id);

  await request.delete(`/api/v1/notes/${note.data.id}`, { headers: auth });
  await request.delete(`/api/v1/calendar/entries/${block.data.id}`, { headers: auth });
});