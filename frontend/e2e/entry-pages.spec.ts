import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A block and an event each have a page of their own.
 *
 * Three things are pinned here:
 *  1. the user's label colour is the block's colour (not the entry type's),
 *  2. the chip says what sits inside the block (tasks / notes counts),
 *  3. clicking a chip opens the block's page — read first, edit as an action —
 *     and that page lists the attached items.
 *
 * Self-contained: the spec registers its own account, so it never depends on
 * the demo account's accumulated state or on what another spec left behind.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eEntryPages123!';
const LABEL_COLOR = '#FF7A59';
/** The five neutral colours reserved for unlabelled items. */
const NEUTRALS = ['#374151', '#4B5563', '#6B7280', '#78716C', '#64748B'];

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, {
    api: API,
    prefix: 'e2e-entry',
    password: PASSWORD,
    timezone: 'Asia/Tehran',
    displayName: 'Entry Pages E2E',
  });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

/** A block that covers "now", so the week view is guaranteed to show it. */
function blockTimes() {
  const start = new Date(Date.now() - 30 * 60_000);
  const end = new Date(Date.now() + 30 * 60_000);
  return { start_at: start.toISOString(), end_at: end.toISOString() };
}

async function createLabel(request: APIRequestContext, token: string, name: string) {
  const created = await request.post(`${API}/labels`, {
    headers: auth(token),
    data: { name, family: 'CUSTOM', color: LABEL_COLOR },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data as { id: string };
}

async function createBlock(request: APIRequestContext, token: string, title: string, labelIds: string[] = []) {
  const calendars = await (await request.get(`${API}/calendar/calendars`, { headers: auth(token) })).json();
  const calendarId = calendars.data[0].id as string;
  const created = await request.post(`${API}/calendar/entries`, {
    headers: auth(token),
    data: {
      calendar_id: calendarId,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title,
      ...blockTimes(),
      label_ids: labelIds.length ? labelIds : undefined,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data as { id: string };
}

async function createTask(request: APIRequestContext, token: string, title: string) {
  const created = await request.post(`${API}/tasks`, {
    headers: auth(token),
    data: { title, estimated_duration_minutes: 30 },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data as { id: string };
}

async function createNote(request: APIRequestContext, token: string, title: string) {
  const created = await request.post(`${API}/notes`, {
    headers: auth(token),
    data: { title, content: 'یادداشت آزمایشی برای صفحهٔ بلوک', privacy_level: 'STANDARD', template_type: 'TEXT' },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data as { id: string };
}

async function attach(request: APIRequestContext, token: string, entryId: string, entityType: 'TASK' | 'NOTE', entityId: string) {
  const attached = await request.post(`${API}/calendar/entries/${entryId}/attach`, {
    headers: auth(token),
    data: { entity_type: entityType, entity_id: entityId },
  });
  expect(attached.ok(), await attached.text()).toBeTruthy();
}

test.describe('block and event pages', () => {
  test.describe.configure({ timeout: 150_000 });

  let current: Session;

  // ONE account for the whole file. `/auth/*` allows ten registrations a minute
  // per IP and the suite already spends most of that; every test here creates
  // its own uniquely-titled label, block, task and note, so isolation does not
  // need a new account.
  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('the label colour is the block colour, and the chip counts what is inside', async ({ page, request }) => {
    const stamp = Date.now();
    const label = await createLabel(request, current.token, `رنگ ${stamp}`);
    const block = await createBlock(request, current.token, `بلوک رنگی ${stamp}`, [label.id]);
    const task = await createTask(request, current.token, `وظیفه داخل بلوک ${stamp}`);
    const note = await createNote(request, current.token, `یادداشت داخل بلوک ${stamp}`);
    await attach(request, current.token, block.id, 'TASK', task.id);
    await attach(request, current.token, block.id, 'NOTE', note.id);

    await page.goto('/calendar');
    await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');

    const chip = page.getByTestId(`cal-entry-${block.id}`).first();
    await expect(chip).toBeVisible({ timeout: 20_000 });

    // The colour on the chip is the label's, not the entry type's.
    await expect(chip).toHaveAttribute('data-entry-color', LABEL_COLOR);
    const bar = await chip.evaluate((element) => getComputedStyle(element).borderInlineStartColor);
    expect(bar).toBe('rgb(255, 122, 89)');

    // And the chip says what sits inside it.
    const attached = chip.getByTestId('cal-entry-attached');
    await expect(attached).toBeVisible();
    await expect(chip.getByTestId('cal-entry-tasks')).toContainText('1');
    await expect(chip.getByTestId('cal-entry-notes')).toContainText('1');
  });

  test('clicking a chip opens the block in a drawer, which lists its items and can edit', async ({ page, request }) => {
    const stamp = Date.now();
    const block = await createBlock(request, current.token, `بلوک مطالعه ${stamp}`);
    const task = await createTask(request, current.token, `کار متصل ${stamp}`);
    await attach(request, current.token, block.id, 'TASK', task.id);

    await page.goto('/calendar');
    await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId(`cal-entry-${block.id}`).first().click();

    // A drawer over the calendar — not a route, not the edit dialog, not the
    // day view. The week stays where it was.
    await expect(page.getByTestId('entry-detail')).toBeVisible();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(page.getByRole('heading', { name: `بلوک مطالعه ${stamp}` })).toBeVisible();

    // What is inside it is listed, by name.
    await expect(page.getByTestId('entry-attached-tasks')).toContainText(`کار متصل ${stamp}`);

    // Editing is an action inside the drawer.
    await page.getByTestId('entry-edit').click();
    await page.getByLabel('عنوان').fill(`بلوک ویرایش‌شده ${stamp}`);
    await page.getByTestId('entry-save').click();
    await expect(page.getByRole('heading', { name: `بلوک ویرایش‌شده ${stamp}` })).toBeVisible({ timeout: 15_000 });

    // Escape closes the drawer and leaves the calendar on the week view.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('entry-detail')).toHaveCount(0);
    await expect(page.getByTestId('cal-view-week')).toHaveAttribute('aria-pressed', 'true');
  });

  test('an event opens in a drawer, and the drawer can edit it', async ({ page, request }) => {
    const stamp = Date.now();
    const label = await createLabel(request, current.token, `رنگ رویداد ${stamp}`);
    const created = await request.post(`${API}/events`, {
      headers: auth(current.token),
      data: {
        title: `رویداد صفحه ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        ...blockTimes(),
        location: 'سالن جلسات',
        label_ids: [label.id],
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const event = (await created.json()).data as { id: string };

    await page.goto('/events');
    await page.getByTestId(`event-open-${event.id}`).click();

    await expect(page.getByTestId('event-detail')).toBeVisible();
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByRole('heading', { name: `رویداد صفحه ${stamp}` })).toBeVisible();
    await expect(page.getByText('سالن جلسات').first()).toBeVisible();
    await expect(page.getByTestId('event-labels')).toContainText(`رنگ رویداد ${stamp}`);

    await page.getByTestId('event-edit-page').click();
    await page.getByLabel('عنوان').fill(`رویداد ویرایش‌شده ${stamp}`);
    await page.getByTestId('event-save').click();
    await expect(page.getByRole('heading', { name: `رویداد ویرایش‌شده ${stamp}` })).toBeVisible({ timeout: 15_000 });
  });

  test('a block with no label wears a neutral colour, not a bright one', async ({ page, request }) => {
    const stamp = Date.now();
    const block = await createBlock(request, current.token, `بلوک بی‌لیبل ${stamp}`);

    await page.goto('/calendar');
    const chip = page.getByTestId(`cal-entry-${block.id}`).first();
    await expect(chip).toBeVisible({ timeout: 20_000 });

    const colour = (await chip.getAttribute('data-entry-color'))?.toUpperCase();
    expect(NEUTRALS, 'an unlabelled block must use the neutral palette').toContain(colour);
  });

  test('a label cannot take one of the five neutral colours', async ({ page, request }) => {
    // The API refuses it — that is the rule.
    const refused = await request.post(`${API}/labels`, {
      headers: auth(current.token),
      data: { name: `لیبل خاکستری ${Date.now()}`, family: 'CUSTOM', color: '#6B7280' },
    });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error.details.reason).toBe('RESERVED_NEUTRAL_COLOR');

    // And the form says so before the round trip.
    await page.goto('/labels');
    await page.getByRole('button', { name: 'لیبل', exact: true }).first().click();
    await page.getByTestId('label-color').fill('#6b7280');
    await expect(page.getByTestId('label-color-error')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ثبت', exact: true })).toBeDisabled();

    // A tinted colour is accepted again.
    await page.getByTestId('label-color').fill('#2563eb');
    await expect(page.getByTestId('label-color-error')).toHaveCount(0);
  });

  test('the block drawer is clean at 375px in both directions', async ({ page, request }) => {
    const stamp = Date.now();
    const block = await createBlock(request, current.token, `بلوک باریک ${stamp}`);

    for (const lang of ['fa', 'en'] as const) {
      await page.addInitScript((code) => localStorage.setItem('yadavar.lang', code), lang);
      await page.setViewportSize({ width: 375, height: 800 });
      await page.goto('/calendar');
      await page.getByTestId(`cal-entry-${block.id}`).first().click();
      await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 20_000 });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `no horizontal overflow in ${lang}`).toBeLessThanOrEqual(1);
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('entry-detail')).toHaveCount(0);
    }
  });
});