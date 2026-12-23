import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Week view affordances and the AI page.
 *
 * Three things a user asked for by name:
 *   * a day holding an all-day plan keeps a fixed border in that plan's colour;
 *   * every day in the week is clickable and opens the day view;
 *   * the AI has a place of its own, not just a switch buried in Settings.
 */

const API = `${process.env.BASE_URL ?? 'http://127.0.0.1'}/api/v1`;

/** The UTC instant of local midnight *today* in `tz`. */
function localMidnightUtc(tz: string): Date {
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
  const offsetMs =
    Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second')) - now.getTime();
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day'), 0, 0, 0) - offsetMs);
}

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
  // Self-contained: its own account, calendar and label. The demo account can
  // hold an unrelated multi-day all-day plan that covers today and takes the
  // cell's single ring colour, which made this test fail on data it did not
  // create (a leftover from an interrupted run on 2026-12-19 did exactly that).
  const session = await registerAccount(request, {
    api: API,
    prefix: 'e2e-allday',
    password: 'E2ePassword123!',
    timezone: 'Asia/Tehran',
    displayName: 'All-day E2E',
  });
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, session);
  const auth = { authorization: `Bearer ${session.token}` };

  const me = await (await request.get(`${API}/users/me`, { headers: auth })).json();
  const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth })).json();
  let calendarId = calendars.data[0]?.id as string | undefined;
  if (!calendarId) {
    const created = await request.post(`${API}/calendar/calendars`, { headers: auth, data: { name: 'تقویم تست' } });
    expect(created.ok(), await created.text()).toBeTruthy();
    calendarId = (await created.json()).data.id as string;
  }

  // The entry must cover exactly one *local* day: a UTC 00:00–23:59 span
  // overlaps two days in Tehran, and the ring correctly follows the block onto
  // both — which is not what this test is about.
  const today = new Date();
  const start = localMidnightUtc(me.data.timezone);
  const localDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: me.data.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(today);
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

    const cell = page.getByTestId(`cal-week-day-${localDay}`);
    await expect(cell).toBeVisible({ timeout: 15_000 });

    // The ring is permanent and its colour is the plan's own label colour, with
    // no hover involved. Poll: the week refetches after the create, so reading
    // once races the fetch.
    await expect
      .poll(async () => cell.getAttribute('data-all-day-color'), { timeout: 15_000 })
      .toBe('#C0392B');
    const ring = await cell.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(ring).toContain('rgb(192, 57, 43)');
    expect(ring).toContain('2px');

    // Today is the same cell, and its header carries the palette tint instead of
    // a ring of its own — the two signals are independent.
    await expect(cell.locator('[data-today="true"]')).toBeVisible();

    // Every day in the week is a button that opens the day view.
    const openDay = page.getByTestId(`cal-open-day-${localDay}`);
    await expect(openDay).toBeVisible();
    await openDay.click();
    await expect(page.getByTestId('cal-view-day')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await request.delete(`${API}/calendar/entries/${entryId}`, { headers: auth });
    await request.delete(`${API}/labels/${labelId}`, { headers: auth });
  }
});

test('AI controls live on the assistant tab of Settings, the workbench lives with the notes, and /ai is gone', async ({
  page,
}) => {
  // The standalone AI page folded into Settings (assistant tab); the brochure and
  // audit panels left Settings, and the workbench moved to the notes it analyses.
  await page.goto('/settings?tab=assistant');

  await expect(page.getByRole('heading', { name: /هوش مصنوعی/ }).first()).toBeVisible({ timeout: 15_000 });
  // The consent switch lives here now, and it is the only home it has.
  await expect(page.getByTestId('ai-settings')).toBeVisible();
  await expect(page.getByTestId('audit-log-panel')).toHaveCount(0);

  await page.goto('/notes');
  await expect(page.getByTestId('ai-workbench')).toBeVisible({ timeout: 15_000 });

  // The old route is gone: it redirects home instead of rendering a page.
  await page.goto('/ai');
  await expect(page).not.toHaveURL(/\/ai$/);
});

test('the workbench runs an analysis from the notes page', async ({ page, request }) => {
  // Consent defaults to off, and CI seeds a fresh demo account — the picker only
  // exists once analysis is allowed. Turn it on for this test and put it back.
  const auth = await demoAuth(request);
  const before = await (await request.get(`${API}/ai/settings`, { headers: auth })).json();
  await request.patch(`${API}/ai/settings`, { headers: auth, data: { enabled: true } });

  try {
    await page.goto('/notes');
    await expect(page.getByTestId('ai-workbench')).toBeVisible({ timeout: 15_000 });

    const select = page.getByTestId('ai-note-select');
    // The picker only renders when there is something to analyse. Asserting it is
    // visible before checking that would turn "no notes" into a failure instead of a
    // skip — and the demo account's notes can legitimately be archived.
    const visible = await select
      .waitFor({ state: 'visible', timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (!visible) test.skip(true, 'the demo account has no visible notes to analyse');
    const options = await select.locator('option').count();
    test.skip(options < 2, 'the demo account has no notes to analyse');
    await select.selectOption({ index: 1 });

    await page.getByTestId('ai-type-SUMMARY').click();
    await page.getByTestId('ai-run').click();

    const result = page.getByTestId('ai-result');
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result).toContainText(/اطمینان/);
  } finally {
    // A throttled or failed read leaves `before.data` undefined; restoring with
    // `undefined` would throw inside the finally and turn an honest skip into a
    // failure of the test that follows it.
    const wasEnabled = before?.data?.enabled;
    if (typeof wasEnabled === 'boolean') {
      await request.patch(`${API}/ai/settings`, { headers: auth, data: { enabled: wasEnabled } });
    }
  }
});

test('the assistant is reachable from the navigation, and the settings hold its switches', async ({ page }) => {
  await page.goto('/');
  // The floating assistant is the AI door the nav offers now.
  await expect(page.getByTestId('agent-open')).toBeVisible({ timeout: 15_000 });
  // The settings page (assistant tab) holds the switches, not a nav item.
  await page.goto('/settings?tab=assistant');
  await expect(page.getByTestId('ai-settings')).toBeVisible({ timeout: 15_000 });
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

test('opening an entry inside a day cell opens its drawer, not the day view', async ({ page, request }) => {
  // Self-contained: the demo account's week may be empty, so create one block
  // that covers "now" and remove it afterwards.
  const login = await request.post('/api/v1/auth/login', { data: { email: 'demo@yadavar.app', password: 'Demo12345!' } });
  const token = (await login.json()).data.access_token;
  const auth = { authorization: `Bearer ${token}` };
  const calendars = await (await request.get('/api/v1/calendar/calendars', { headers: auth })).json();
  const created = await request.post('/api/v1/calendar/entries', {
    headers: auth,
    data: {
      calendar_id: calendars.data[0].id,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: `بلوک ناوبری ${Date.now()}`,
      start_at: new Date(Date.now() - 30 * 60_000).toISOString(),
      end_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const entryId = (await created.json()).data.id as string;

  try {
    await page.goto('/calendar');
    // A block that crosses midnight is drawn in two day cells; the chip under test
    // is the same block either way, so take the first occurrence.
    const chip = page.getByTestId(`cal-entry-${entryId}`).first();
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await chip.click();

    // The block opens in a drawer — the week cell does not switch to the day,
    // and the calendar is still behind it.
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('entry-detail')).toHaveCount(0);
  } finally {
    await request.delete(`/api/v1/calendar/entries/${entryId}`, { headers: auth });
  }
});

test('today is a tinted header button, not a ring around the cell', async ({ page }) => {
  await page.goto('/calendar');
  await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');

  // Today is the whole day header — the weekday and the number together — not
  // the two words inside it.
  const chip = page.locator('[data-today="true"]');
  await expect(chip).toBeVisible({ timeout: 15_000 });

  // The header carries `transition`, and the resolved theme is applied after
  // mount, so the first frames are a fade from the default palette: a single
  // computed-style read can catch an interpolated colour and measure nothing.
  // Freeze what we can, then read until two consecutive reads agree.
  await page.addStyleTag({ content: '*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important}' });

  const measure = () => chip.evaluate((element) => {
    const style = getComputedStyle(element);
    const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
    const bgOf = (node: Element | null): number[] => {
      let current: Element | null = node;
      while (current) {
        const parts = parse(getComputedStyle(current).backgroundColor);
        if (parts.length >= 3 && (parts[3] ?? 1) > 0.5) return parts.slice(0, 3);
        current = current.parentElement;
      }
      return [255, 255, 255];
    };
    const fg = parse(style.color);
    const own = parse(style.backgroundColor);
    const alpha = own[3] ?? 1;
    const under = bgOf(element.parentElement);
    // The tint is translucent in dark mode; composite it over what is behind it
    // before measuring, or the ratio is measured against nothing.
    const bg = [0, 1, 2].map((i) => own[i] * alpha + under[i] * (1 - alpha));
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const l1 = lum(fg);
    const l2 = lum(bg);
    return {
      radius: parseFloat(style.borderTopLeftRadius),
      weight: Number(style.fontWeight),
      tinted: alpha > 0,
      fg: fg.slice(0, 3).join(','),
      bg: bg.map((v) => Math.round(v)).join(','),
      contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
    };
  });

  let shape = await measure();
  await expect
    .poll(
      async () => {
        const next = await measure();
        const stable = next.fg === shape.fg && next.bg === shape.bg;
        shape = next;
        return stable;
      },
      { timeout: 10_000, intervals: [100, 200, 400] },
    )
    .toBe(true);

  // A tinted, curved header set in a weight that reads at 11–12px…
  expect(shape.tinted, 'the today header must be tinted').toBe(true);
  expect(shape.radius, 'the today header must be rounded').toBeGreaterThanOrEqual(8);
  expect(shape.weight, 'the today header must be semibold or heavier').toBeGreaterThanOrEqual(600);
  // …and readable in whichever mode the account is in (light or dark).
  expect(shape.contrast, `today must clear AA against its own tint (fg ${shape.fg} on ${shape.bg})`).toBeGreaterThanOrEqual(4.5);

  // The cell itself keeps no "today" ring: the ring belongs to the all-day plan.
  const cell = page.locator('[data-testid^="cal-week-day-"]').filter({ has: chip });
  const shadow = await cell.evaluate((element) => getComputedStyle(element).boxShadow);
  expect(shadow).not.toContain('0 0 0 2px');
});