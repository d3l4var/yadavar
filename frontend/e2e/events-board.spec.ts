import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Events board — grouped by time, filterable, all-day aware.
 *
 * Five events are seeded through the API (today, tomorrow, this week, a past
 * one and a cancelled one) so every group, stat and filter has something real
 * to act on. Dates are computed in Tehran wall time (UTC+03:30, no DST).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eEvents12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}
const auth = (session: Session) => ({ authorization: `Bearer ${session.token}`, 'content-type': 'application/json' });

const tehranDay = (offsetDays: number): string =>
  new Date(Date.now() + 3.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

const at = (offsetDays: number, hour: number, minutes = 0): string =>
  `${tehranDay(offsetDays)}T${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00+03:30`;

test.describe('events board', () => {
  test.describe.configure({ timeout: 90_000 });
  const stamp = Date.now();
  const title = {
    today: `رویداد امروز ${stamp}`,
    tomorrow: `رویداد فردا ${stamp}`,
    week: `رویداد هفته ${stamp}`,
    past: `رویداد گذشته ${stamp}`,
    canceled: `رویداد لغوشده ${stamp}`,
  };
  let session: Session;
  const ids: Record<string, string> = {};

  async function makeEvent(
    request: import('@playwright/test').APIRequestContext,
    name: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const res = await request.post(`${API}/events`, {
      headers: auth(session),
      data: { title: name, origin: 'PERSONAL', ...body },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return (await res.json()).data.id as string;
  }

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-events',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Events E2E',
    });

    ids.today = await makeEvent(request, title.today, {
      event_type: 'MEETING',
      commitment_status: 'TENTATIVE',
      start_at: at(0, 10),
      end_at: at(0, 11, 30),
      location: 'اتاق الف',
      description: 'یادداشت رویداد امروز',
    });
    ids.tomorrow = await makeEvent(request, title.tomorrow, {
      event_type: 'CLASS',
      commitment_status: 'CONFIRMED',
      start_at: at(1, 9),
      end_at: at(1, 10),
    });
    ids.week = await makeEvent(request, title.week, {
      event_type: 'APPOINTMENT',
      commitment_status: 'CONFIRMED',
      start_at: at(3, 12),
      end_at: at(3, 13),
      all_day: true,
    });
    ids.past = await makeEvent(request, title.past, {
      event_type: 'SOCIAL',
      commitment_status: 'TENTATIVE',
      start_at: at(-2, 18),
      end_at: at(-2, 19),
    });
    ids.canceled = await makeEvent(request, title.canceled, {
      event_type: 'MEETING',
      commitment_status: 'CONFIRMED',
      start_at: at(0, 15),
      end_at: at(0, 16),
    });
    const canceled = await request.post(`${API}/events/${ids.canceled}/cancel`, { headers: auth(session), data: {} });
    expect(canceled.ok()).toBeTruthy();
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('groups events by time, shows stats, duration, location and muted cancelled rows', async ({ page }) => {
    await signIn(page);
    await page.goto('/events');

    await expect(page.getByTestId('events-stats')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('events-board')).toBeVisible();

    // Today holds both the meeting and the cancelled one; tomorrow and the week follow.
    const today = page.getByTestId('event-group-today');
    await expect(today).toBeVisible();
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText(title.today);
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('اتاق الف');
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('یادداشت رویداد امروز');
    await expect(today.getByTestId(`event-card-${ids.today}`)).toContainText('ساعت');
    await expect(page.getByTestId('event-group-tomorrow')).toContainText(title.tomorrow);
    await expect(page.getByTestId('event-group-thisWeek')).toContainText(title.week);
    await expect(page.getByTestId('event-group-thisWeek')).toContainText('تمام روز');
    await expect(page.getByTestId('event-group-past')).toContainText(title.past);

    // A cancelled event is struck through and offers no actions on the card.
    const canceledCard = today.getByTestId(`event-card-${ids.canceled}`);
    await expect(canceledCard).toContainText(title.canceled);
    await expect(canceledCard.locator('.line-through')).toBeVisible();
    await expect(canceledCard.getByTestId(`event-confirm-${ids.canceled}`)).toHaveCount(0);
    await expect(canceledCard.getByTestId(`event-cancel-${ids.canceled}`)).toHaveCount(0);

    // An active tentative event keeps its actions.
    await expect(today.getByTestId(`event-confirm-${ids.today}`)).toBeVisible();
  });

  test('search, type, commitment, scope and status narrow the board; empty result offers a reset', async ({ page }) => {
    await signIn(page);
    await page.goto('/events');
    await expect(page.getByTestId('events-board')).toBeVisible({ timeout: 20_000 });

    // Search over title/location/description.
    await page.getByTestId('events-search').fill(title.tomorrow);
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);
    await expect(page.getByTestId('event-group-past')).toHaveCount(0);
    await page.getByTestId('events-search').fill('اتاق الف');
    await expect(page.getByTestId('event-group-today')).toBeVisible();
    await expect(page.getByTestId('event-group-tomorrow')).toHaveCount(0);
    await page.getByTestId('events-search').fill('');

    // Type filter.
    await page.getByTestId('events-filter-type').selectOption('CLASS');
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);

    // Commitment filter combined with type reset. The cancelled event is a
    // confirmed commitment, so today keeps that card and loses the tentative one.
    await page.getByTestId('events-filter-type').selectOption('');
    await page.getByTestId('events-filter-commitment').selectOption('CONFIRMED');
    await expect(page.getByTestId('event-group-tomorrow')).toBeVisible();
    await expect(page.getByTestId(`event-card-${ids.today}`)).toHaveCount(0);
    await expect(page.getByTestId(`event-card-${ids.canceled}`)).toBeVisible();
    await page.getByTestId('events-filter-commitment').selectOption('');

    // Scope: upcoming hides the past group; past shows only it.
    await page.getByTestId('events-scope-upcoming').click();
    await expect(page.getByTestId('event-group-past')).toHaveCount(0);
    await expect(page.getByTestId('event-group-today')).toBeVisible();
    await page.getByTestId('events-scope-past').click();
    await expect(page.getByTestId('event-group-past')).toBeVisible();
    await expect(page.getByTestId('event-group-today')).toHaveCount(0);
    await page.getByTestId('events-scope-all').click();

    // Status filter goes to the API and the empty state offers to clear filters.
    await page.getByTestId('events-filter-status').selectOption('CANCELED');
    await expect(page.getByTestId('event-group-today')).toContainText(title.canceled);
    await expect(page.getByTestId(`event-card-${ids.today}`)).toHaveCount(0);
    await page.getByTestId('events-filter-status').selectOption('');
    await page.getByTestId('events-search').fill('هیچ‌چیز-پیدا-نمی‌شود');
    await expect(page.getByTestId('events-empty-filter')).toBeVisible();
    await page.getByTestId('events-clear-filters').click();
    await expect(page.getByTestId('events-board')).toBeVisible();
    await expect(page.getByTestId('events-search')).toHaveValue('');
  });

  test('all-day can be set and location/description can be cleared from the edit modal', async ({ page, request }) => {
    await signIn(page);
    await page.goto('/events');
    await expect(page.getByTestId('events-board')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId(`event-edit-${ids.today}`).click();
    const allDay = page.getByTestId('event-all-day');
    await expect(allDay).not.toBeChecked();
    await allDay.check();
    await page.getByLabel('مکان').fill('');
    await page.getByLabel('توضیح').fill('');
    await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
    await expect(page.getByText('رویداد ویرایش شد.')).toBeVisible({ timeout: 15_000 });

    const card = page.getByTestId(`event-card-${ids.today}`);
    await expect(card).toContainText('تمام روز');
    await expect(card).not.toContainText('اتاق الف');

    const fetched = await request.get(`${API}/events/${ids.today}`, { headers: auth(session) });
    const data = (await fetched.json()).data as { all_day: boolean; location: string | null; description: string | null };
    expect(data.all_day).toBe(true);
    expect(data.location).toBeNull();
    expect(data.description).toBeNull();
  });

  test('attendees can be added and removed in the drawer, and the linked block follows all_day and location', async ({
    page,
    request,
  }) => {
    const start = new Date(Date.now() + 5 * 86_400_000);
    const end = new Date(start.getTime() + 3_600_000);
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد مهمان ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: end.toISOString(),
        location: 'اتاق الف',
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;
    const attached = await request.post(`${API}/events/${id}/add-to-calendar`, { headers: auth(session), data: {} });
    expect(attached.ok(), await attached.text()).toBeTruthy();
    const entryId = (await attached.json()).data.id as string;

    await signIn(page);
    await page.goto('/events');
    await page.getByTestId(`event-open-${id}`).click();
    const people = page.getByTestId('event-people');
    await expect(people).toBeVisible({ timeout: 15_000 });

    // Add with a name only.
    await page.getByTestId('attendee-name').fill('سارا');
    await page.getByTestId('attendee-add').click();
    await expect(people).toContainText('سارا', { timeout: 10_000 });
    await expect(people).toContainText('(1)');

    // An invalid email disables the add button and explains why.
    await page.getByTestId('attendee-name').fill('حسن');
    await page.getByTestId('attendee-email').fill('not-an-email');
    await expect(page.getByTestId('attendee-email-error')).toBeVisible();
    await expect(page.getByTestId('attendee-add')).toBeDisabled();
    await page.getByTestId('attendee-email').fill('hasan@example.com');
    await page.getByTestId('attendee-add').click();
    await expect(people).toContainText('hasan@example.com', { timeout: 10_000 });
    await expect(people).toContainText('(2)');

    // Remove the first attendee: the server list is replaced, not appended.
    await page.getByTestId('attendee-remove-0').click();
    await expect(people).not.toContainText('سارا', { timeout: 10_000 });
    await expect(people).toContainText('حسن');
    const listed = await request.get(`${API}/events/${id}`, { headers: auth(session) });
    const attendees =
      ((await listed.json()).data as { event_attendees?: Array<{ name: string }> }).event_attendees ?? [];
    expect(attendees.map((a) => a.name)).toEqual(['حسن']);

    // Edit from the drawer: all-day and the new location must reach the linked block.
    await page.getByTestId('event-edit-page').click();
    await page.getByTestId('event-all-day').check();
    await page.getByLabel('مکان').fill('اتاق ب');
    await page.getByTestId('event-save').click();
    await expect(page.getByText('رویداد ویرایش شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('event-detail')).toContainText('اتاق ب');

    const entry = await request.get(`${API}/calendar/entries/${entryId}`, { headers: auth(session) });
    const entryData = (await entry.json()).data as { all_day: boolean; location: string | null };
    expect(entryData.all_day).toBe(true);
    expect(entryData.location).toBe('اتاق ب');

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test('preparation and follow-up templates can be enabled, added by name and disabled', async ({ page, request }) => {
    const start = new Date(Date.now() + 6 * 86_400_000);
    const end = new Date(start.getTime() + 3_600_000);
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد قالب ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;

    await signIn(page);
    await page.goto('/events');
    await page.getByTestId(`event-open-${id}`).click();
    const templates = page.getByTestId('event-templates');
    await expect(templates).toBeVisible({ timeout: 20_000 });

    // One click enables a suggested template; a custom name goes through the input.
    await page.getByTestId('prep-suggest-CHECKLIST').click();
    await expect(page.getByTestId('prep-enabled-CHECKLIST')).toContainText('چک‌لیست', { timeout: 10_000 });
    await page.getByTestId('prep-input').fill('budget');
    await page.getByTestId('prep-add').click();
    await expect(page.getByTestId('prep-enabled-BUDGET')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('followup-suggest-THANK_YOU').click();
    await expect(page.getByTestId('followup-enabled-THANK_YOU')).toContainText('تشکر', { timeout: 10_000 });

    let listed = await request.get(`${API}/events/${id}`, { headers: auth(session) });
    let data = (await listed.json()).data as {
      event_preparations?: Array<{ template_type: string; is_enabled: boolean }>;
      event_followups?: Array<{ template_type: string; is_enabled: boolean }>;
    };
    expect(data.event_preparations?.map((item) => item.template_type).sort()).toEqual(['BUDGET', 'CHECKLIST']);
    expect(data.event_preparations?.every((item) => item.is_enabled)).toBe(true);
    expect(data.event_followups?.some((item) => item.template_type === 'THANK_YOU' && item.is_enabled)).toBe(true);

    // Disabling keeps the row but flips is_enabled; the chip turns into a dashed "+".
    await page.getByTestId('prep-toggle-CHECKLIST').click();
    await expect(page.getByTestId('prep-enabled-CHECKLIST')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('prep-toggle-CHECKLIST')).toContainText('چک‌لیست');
    listed = await request.get(`${API}/events/${id}`, { headers: auth(session) });
    data = (await listed.json()).data as { event_preparations?: Array<{ template_type: string; is_enabled: boolean }> };
    expect(data.event_preparations?.find((item) => item.template_type === 'CHECKLIST')?.is_enabled).toBe(false);

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test('cancelling an event releases its calendar block and refuses rescheduling', async ({ page, request }) => {
    const start = new Date(Date.now() + 7 * 86_400_000);
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد لغو ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;
    const attached = await request.post(`${API}/events/${id}/add-to-calendar`, { headers: auth(session), data: {} });
    expect(attached.ok(), await attached.text()).toBeTruthy();
    const entryId = (await attached.json()).data.id as string;

    await signIn(page);
    await page.goto('/events');
    await page.getByTestId(`event-open-${id}`).click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('event-cancel').click();

    // The drawer turns read-only for the event, and the slot is handed back.
    await expect(page.getByTestId('event-cancel')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('event-confirm')).toHaveCount(0);
    await expect
      .poll(async () => {
        const fetched = await request.get(`${API}/events/${id}`, { headers: auth(session) });
        return (await fetched.json()).data.calendar_entry_id;
      })
      .toBeNull();

    const gone = await request.get(`${API}/calendar/entries/${entryId}`, { headers: auth(session) });
    expect(gone.status()).toBe(404);
    const again = await request.post(`${API}/events/${id}/add-to-calendar`, { headers: auth(session), data: {} });
    expect(again.status()).toBe(400);

    // Back on the board the event stays visible, struck through.
    await page.goto('/events');
    const card = page.getByTestId(`event-card-${id}`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator('.line-through')).toBeVisible();

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test('editing the mirrored block from the calendar updates the event', async ({ page, request }) => {
    const start = new Date(Date.now() + 2 * 3_600_000);
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد آینه ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
        location: 'اتاق الف',
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;
    const attached = await request.post(`${API}/events/${id}/add-to-calendar`, { headers: auth(session), data: {} });
    expect(attached.ok(), await attached.text()).toBeTruthy();
    const entryId = (await attached.json()).data.id as string;

    await signIn(page);
    await page.goto('/calendar');
    await page.getByTestId(`cal-entry-${entryId}`).first().click();
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('entry-edit').click();
    await page.getByTestId('entry-all-day').check();
    const location = page.getByRole('textbox', { name: /^مکان/ });
    await location.fill('اتاق بلوک');
    await page.getByTestId('entry-save').click();
    await expect(page.getByText('تغییرات ذخیره شد.').first()).toBeVisible({ timeout: 15_000 });

    const fetched = await request.get(`${API}/events/${id}`, { headers: auth(session) });
    const event = (await fetched.json()).data as { location: string | null; all_day: boolean };
    expect(event.location).toBe('اتاق بلوک');
    expect(event.all_day).toBe(true);

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test('the drawer adds an event to the calendar and hides the action when the event has no end time', async ({
    page,
    request,
  }) => {
    const start = new Date(Date.now() + 8 * 86_400_000);
    const scheduled = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد افزودن ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    });
    expect(scheduled.ok(), await scheduled.text()).toBeTruthy();
    const scheduledId = (await scheduled.json()).data.id as string;

    // A timed event gets a block at creation. Delete that block from the calendar
    // side, then edit the event: the edit drops the dead link, which is exactly
    // the state where "add to calendar" has to come back.
    const firstEntry = (await scheduled.json()).data.calendar_entry_id as string | null;
    expect(firstEntry).toBeTruthy();
    const removed = await request.delete(`${API}/calendar/entries/${firstEntry}`, { headers: auth(session) });
    expect(removed.ok(), await removed.text()).toBeTruthy();
    const edited = await request.patch(`${API}/events/${scheduledId}`, {
      headers: auth(session),
      data: { title: `رویداد افزودن ${stamp} (باز)` },
    });
    expect(edited.ok(), await edited.text()).toBeTruthy();
    expect((await edited.json()).data.calendar_entry_id).toBeNull();

    // A start without an end cannot become a calendar block.
    const timeless = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد بدون پایان ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
      },
    });
    expect(timeless.ok(), await timeless.text()).toBeTruthy();
    const timelessId = (await timeless.json()).data.id as string;

    await signIn(page);
    await page.goto('/events');
    await expect(page.getByTestId(`event-calendar-${timelessId}`)).toHaveCount(0, { timeout: 20_000 });
    await page.getByTestId(`event-open-${timelessId}`).click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('event-add-calendar')).toHaveCount(0);

    // A fresh visit closes the drawer reliably before opening the scheduled event.
    await page.goto('/events');
    await page.getByTestId(`event-open-${scheduledId}`).click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 20_000 });
    // The board row offers it again now that the link is gone.
    await expect(page.getByTestId(`event-calendar-${scheduledId}`)).toBeVisible();
    const addButton = page.getByTestId('event-add-calendar');
    await addButton.click();
    await expect(page.getByText('به تقویم اضافه شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('event-add-calendar')).toHaveCount(0, { timeout: 10_000 });
    await expect
      .poll(async () => {
        const fetched = await request.get(`${API}/events/${scheduledId}`, { headers: auth(session) });
        return ((await fetched.json()).data as { calendar_entry_id: string | null }).calendar_entry_id;
      })
      .not.toBeNull();

    await request.delete(`${API}/events/${scheduledId}`, { headers: auth(session) });
    await request.delete(`${API}/events/${timelessId}`, { headers: auth(session) });
  });

  test('an undated event still reaches the board through its own window', async ({ page, request }) => {
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد بی‌تاریخ ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data.id as string;

    await signIn(page);
    await page.goto('/events');
    const card = page.getByTestId(`event-card-${id}`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('event-group-later')).toContainText(`رویداد بی‌تاریخ ${stamp}`);

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test('an event can be made timeless from the edit modal and its calendar block is released', async ({ page, request }) => {
    const start = new Date(Date.now() + 6 * 86_400_000 + 3_600_000);
    const created = await request.post(`${API}/events`, {
      headers: auth(session),
      data: {
        title: `رویداد بی‌زمان ${stamp}`,
        event_type: 'MEETING',
        origin: 'PERSONAL',
        commitment_status: 'TENTATIVE',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const createdData = (await created.json()).data as { id: string; calendar_entry_id: string | null };
    const id = createdData.id;
    const entryId = createdData.calendar_entry_id;
    expect(entryId).toBeTruthy();

    await signIn(page);
    await page.goto('/events');
    await page.getByTestId(`event-open-${id}`).click();
    await expect(page.getByTestId('event-detail')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('event-edit-page').click();

    // Empty both datetime-local inputs: the event becomes timeless.
    const timeInputs = page.locator('input[type="datetime-local"]');
    await expect(timeInputs).toHaveCount(2);
    await timeInputs.nth(0).fill('');
    await timeInputs.nth(1).fill('');
    await page.getByTestId('event-save').click();
    await expect(page.getByText('رویداد ویرایش شد.')).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(async () => {
        const fetched = await request.get(`${API}/events/${id}`, { headers: auth(session) });
        const data = (await fetched.json()).data as { start_at: string | null; end_at: string | null; calendar_entry_id: string | null };
        return [data.start_at, data.end_at, data.calendar_entry_id].join('|');
      })
      .toBe('||');

    const gone = await request.get(`${API}/calendar/entries/${entryId as string}`, { headers: auth(session) });
    expect(gone.status()).toBe(404);

    // The drawer now shows no time and no add-to-calendar action.
    await page.goto('/events');
    await expect(page.getByTestId(`event-card-${id}`)).toBeVisible({ timeout: 20_000 });

    await request.delete(`${API}/events/${id}`, { headers: auth(session) });
  });

  test.afterAll(async ({ request }) => {
    for (const id of Object.values(ids)) {
      await request.delete(`${API}/events/${id}`, { headers: auth(session) });
    }
  });
});
