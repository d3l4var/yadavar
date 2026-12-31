import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Editing must be able to clear a field.
 *
 * Emptying a field in an edit form used to send `undefined` ("not sent"), so the
 * old value stayed on the server. Tasks, labels and blocks are fixed to send null
 * (their PATCH schemas accept it); the block edit modal also carries the all-day
 * switch now that CalendarEntryUpdateSchema accepts all_day.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eEditClear12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (session: Session) => ({ authorization: `Bearer ${session.token}`, 'content-type': 'application/json' });

test.describe('edit forms clear fields', () => {
  test.describe.configure({ timeout: 90_000 });
  let session: Session;
  let calendarId: string;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-editclear',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Edit Clear E2E',
    });
    const calendars = await request.get(`${API}/calendar/calendars`, { headers: auth(session) });
    calendarId = (await calendars.json()).data[0].id as string;
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('a task edit can clear description, priority, energy, duration and context', async ({ page, request }) => {
    const created = await request.post(`${API}/tasks`, {
      headers: auth(session),
      data: {
        title: `کار پاک‌سازی ${Date.now()}`,
        description: 'توضیح اولیه',
        context: 'خانه',
        user_priority: 'HIGH',
        energy_level: 'LOW',
        estimated_duration_minutes: 30,
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const taskId = (await created.json()).data.id as string;

    await signIn(page);
    await page.goto(`/tasks?task=${taskId}`);

    const description = page.getByRole('textbox', { name: 'توضیح', exact: true });
    await expect(description).toBeVisible({ timeout: 20_000 });
    await expect(description).toHaveValue('توضیح اولیه');

    await description.fill('');
    await page.getByRole('combobox', { name: 'اولویت', exact: true }).selectOption('');
    await page.getByRole('combobox', { name: 'انرژی', exact: true }).selectOption('');
    await page.getByRole('spinbutton', { name: 'مدت (دقیقه)', exact: true }).fill('');
    await page.getByRole('textbox', { name: 'زمینه', exact: true }).fill('');
    await page.getByRole('button', { name: 'ذخیره تغییرات', exact: true }).click();
    await expect(page.getByText('ذخیره شد.').first()).toBeVisible({ timeout: 15_000 });

    const fetched = await request.get(`${API}/tasks/${taskId}`, { headers: auth(session) });
    const data = (await fetched.json()).data as Record<string, unknown>;
    expect(data.description).toBeNull();
    expect(data.context).toBeNull();
    expect(data.user_priority).toBeNull();
    expect(data.energy_level).toBeNull();
    expect(data.estimated_duration_minutes).toBeNull();
  });

  test('a label edit can clear its description', async ({ page, request }) => {
    const created = await request.post(`${API}/labels`, {
      headers: auth(session),
      data: { name: `لیبل پاک‌سازی ${Date.now()}`, family: 'SUBJECT', color: '#2563eb', description: 'توضیح قدیمی' },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const labelId = (await created.json()).data.id as string;

    await signIn(page);
    await page.goto('/labels');
    await page.getByTestId(`label-edit-${labelId}`).click();
    await expect(page.getByTestId('label-description')).toHaveValue('توضیح قدیمی');
    // The modal focuses its first field 30ms after opening; under CI load a
    // fill can land before React has settled and the submit then sends the old
    // description. The preview is rendered from the form state, so waiting for
    // it to drop the old text proves the clear reached the form before submit.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await page.getByTestId('label-description').fill('');
      if (!(await page.getByTestId('label-preview').innerText()).includes('توضیح قدیمی')) break;
    }
    await expect(page.getByTestId('label-preview')).not.toContainText('توضیح قدیمی');
    await page.getByRole('button', { name: 'ثبت', exact: true }).click();
    await expect(page.getByText('لیبل ویرایش شد.')).toBeVisible({ timeout: 15_000 });

    const fetched = await request.get(`${API}/labels/${labelId}`, { headers: auth(session) });
    expect(((await fetched.json()).data as { description: string | null }).description).toBeNull();
  });

  test('a block edit can clear description/location and switch to all-day', async ({ page, request }) => {
    // Today, a couple of hours out: the calendar opens on the current week.
    const start = new Date(Date.now() + 2 * 3_600_000);
    const created = await request.post(`${API}/calendar/entries`, {
      headers: auth(session),
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: `بلوک پاک‌سازی ${Date.now()}`,
        description: 'توضیح بلوک',
        location: 'اتاق ۱',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3_600_000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const entryId = (await created.json()).data.id as string;

    await signIn(page);
    await page.goto('/calendar');
    await page.getByTestId(`cal-entry-${entryId}`).first().click();
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('entry-edit').click();

    const allDay = page.getByTestId('entry-all-day');
    await expect(allDay).toBeVisible();
    await expect(allDay).not.toBeChecked();
    await allDay.check();
    const description = page.getByRole('textbox', { name: /^توضیح/ });
    await expect(description).toHaveValue('توضیح بلوک');
    await description.fill('');
    const location = page.getByRole('textbox', { name: /^مکان/ });
    await expect(location).toHaveValue('اتاق ۱');
    await location.fill('');
    await page.getByTestId('entry-save').click();
    await expect(page.getByText('تغییرات ذخیره شد.').first()).toBeVisible({ timeout: 15_000 });

    const fetched = await request.get(`${API}/calendar/entries/${entryId}`, { headers: auth(session) });
    const data = (await fetched.json()).data as { all_day: boolean; description: string | null; location: string | null };
    expect(data.all_day).toBe(true);
    expect(data.description).toBeNull();
    expect(data.location).toBeNull();
  });
});
