import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * One task, one scheduling control: the user picks "due date" or "start & end".
 *
 * The two used to be separate surfaces (a due field inside the edit form, and a
 * collapsible "schedule in calendar" panel). Now the drawer has a single
 * section whose mode switch swaps the fields, and the server backs both halves:
 * POST /tasks/:id/schedule moves the block instead of stacking a second one,
 * DELETE /tasks/:id/schedule deletes the block and returns the task to READY.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eTaskSched12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (session: Session) => ({ authorization: `Bearer ${session.token}` });
const toLocal = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

test.describe('task scheduling modes', () => {
  test.describe.configure({ timeout: 60_000 });
  let session: Session;
  let taskId: string;

  test.beforeAll(async ({ request }) => {
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-tasksched',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Task Sched',
    });
  });

  test.beforeEach(async ({ request }) => {
    const created = await request.post(`${API}/tasks`, {
      headers: auth(session),
      data: { title: `کار زمان‌بندی ${Date.now()}`, estimated_duration_minutes: 45 },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    taskId = (await created.json()).data.id;
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('one control switches between due date and a start/end block, and schedules the block', async ({ page }) => {
    await signIn(page);
    await page.goto(`/tasks?task=${taskId}`);

    await expect(page.getByTestId('task-schedule')).toBeVisible();
    await expect(page.getByTestId('task-schedule-mode-due')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('task-schedule-due')).toBeVisible();

    await page.getByTestId('task-schedule-mode-window').click();
    await expect(page.getByTestId('task-schedule-window')).toBeVisible();
    await expect(page.getByTestId('task-schedule-calendar')).toBeVisible();
    await expect(page.getByTestId('task-schedule-start')).not.toHaveValue('');
    await expect(page.getByTestId('task-schedule-end')).not.toHaveValue('');

    const start = new Date(Date.now() + 5 * 3_600_000);
    start.setMinutes(0, 0, 0);
    await page.getByTestId('task-schedule-start').fill(toLocal(start));
    await page.getByTestId('task-schedule-end').fill(toLocal(new Date(start.getTime() + 45 * 60_000)));
    await page.getByTestId('task-schedule-save').click();

    await expect(page.getByTestId('task-unschedule')).toBeVisible({ timeout: 15_000 });

    // Switching to "due" keeps the block until the user removes it, and says so.
    await page.getByTestId('task-schedule-mode-due').click();
    await expect(page.getByTestId('task-schedule-due')).toBeVisible();
    await expect(page.getByTestId('task-unschedule')).toBeVisible();
  });

  test('a scheduled task opens in start/end mode and removing the block returns it to READY', async ({
    page,
    request,
  }) => {
    const calendars = await request.get(`${API}/calendar/calendars`, { headers: auth(session) });
    expect(calendars.ok()).toBeTruthy();
    const calendarId = (await calendars.json()).data[0].id;
    const start = new Date(Date.now() + 6 * 3_600_000);
    const scheduled = await request.post(`${API}/tasks/${taskId}/schedule`, {
      headers: auth(session),
      data: {
        calendar_id: calendarId,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
      },
    });
    expect(scheduled.ok(), await scheduled.text()).toBeTruthy();

    await signIn(page);
    await page.goto(`/tasks?task=${taskId}`);
    await expect(page.getByTestId('task-schedule-mode-window')).toHaveAttribute('aria-selected', 'true');

    await page.getByTestId('task-unschedule').click();
    await expect(page.getByTestId('task-unschedule')).toHaveCount(0, { timeout: 15_000 });

    const refreshed = await request.get(`${API}/tasks/${taskId}`, { headers: auth(session) });
    const task = (await refreshed.json()).data;
    expect(task.scheduled_slot_id).toBeNull();
    expect(task.status).toBe('READY');
  });


  test('deleting a scheduled block from the calendar returns the task to READY', async ({ page, request }) => {
    const calendars = await request.get(`${API}/calendar/calendars`, {
      headers: { ...auth(session), 'content-type': 'application/json' },
    });
    const calendarId = (await calendars.json()).data[0].id as string;
    const start = new Date(Date.now() + 6 * 3_600_000);
    const scheduled = await request.post(`${API}/tasks/${taskId}/schedule`, {
      headers: { ...auth(session), 'content-type': 'application/json' },
      data: {
        calendar_id: calendarId,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 45 * 60_000).toISOString(),
      },
    });
    expect(scheduled.ok(), await scheduled.text()).toBeTruthy();
    const slotId = (await scheduled.json()).data.calendar_entry.id as string;

    await signIn(page);
    await page.goto('/calendar');
    await page.getByTestId(`cal-entry-${slotId}`).first().click();
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 20_000 });
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTestId('entry-delete').click();

    await expect
      .poll(async () => {
        const fetched = await request.get(`${API}/tasks/${taskId}`, { headers: auth(session) });
        const data = (await fetched.json()).data as { scheduled_slot_id: string | null; status: string };
        return `${data.scheduled_slot_id ?? 'none'}:${data.status}`;
      })
      .toBe('none:READY');
  });
});
