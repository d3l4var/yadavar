import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Selection, bulk actions, and the location manager.
 *
 * The lists let the user tick rows and act on them at once; the location section
 * lets them keep places instead of typing coordinates. Both are exercised against
 * a fresh account so nothing here depends on the demo fixture.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eBulk12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, { api: API, prefix: 'e2e-bulk', password: PASSWORD, timezone: 'Asia/Tehran', displayName: 'Bulk E2E' });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

async function createTask(request: APIRequestContext, token: string, title: string, extra: Record<string, unknown> = {}) {
  const created = await request.post(`${API}/tasks`, { headers: auth(token), data: { title, ...extra } });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data as { id: string; title: string };
}

test.describe('selection, bulk actions and locations', () => {
  test.describe.configure({ timeout: 150_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('a long task title keeps its width and the badges move below it', async ({ page, request }) => {
    const stamp = Date.now();
    const long = `بررسی جامع معماری سرویس گزارش‌گیری هفتگی و تصمیم‌های باز ${stamp}`;
    const task = await createTask(request, current.token, long, { user_priority: 'HIGH', energy_level: 'HIGH' });
    await request.post(`${API}/labels`, {
      headers: auth(current.token),
      data: { name: `برچسب ${stamp}`, family: 'CUSTOM', color: '#2563EB' },
    }).then(async (label) => {
      const id = (await label.json()).data.id as string;
      await request.post(`${API}/labels/${id}/assign`, {
        headers: auth(current.token),
        data: { entity_type: 'TASK', entity_id: task.id },
      });
    });

    await page.goto('/tasks');
    const row = page.locator('li', { hasText: long }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });

    const geometry = await row.evaluate((element) => {
      const title = element.querySelector('p');
      const badges = element.querySelectorAll('span.inline-flex, span.rounded-full');
      const titleRect = title?.getBoundingClientRect();
      const rowRect = element.getBoundingClientRect();
      const badgeRects = [...badges].map((badge) => badge.getBoundingClientRect());
      return {
        titleWidth: titleRect?.width ?? 0,
        rowWidth: rowRect.width,
        titleBottom: titleRect?.bottom ?? 0,
        badgeTop: badgeRects.length ? Math.min(...badgeRects.map((rect) => rect.top)) : null,
      };
    });

    // The title owns most of the row instead of being squeezed by the badges…
    expect(geometry.titleWidth / geometry.rowWidth).toBeGreaterThan(0.55);
    // …and the badges sit under it, not beside it.
    if (geometry.badgeTop !== null) {
      expect(geometry.badgeTop).toBeGreaterThanOrEqual(geometry.titleBottom - 2);
    }
  });

  test('tasks can be selected, re-statused and deleted in bulk', async ({ page, request }) => {
    const stamp = Date.now();
    const first = await createTask(request, current.token, `گروهی یک ${stamp}`);
    const second = await createTask(request, current.token, `گروهی دو ${stamp}`);

    await page.goto('/tasks');
    await expect(page.getByTestId(`task-row-${first.id}`)).toBeVisible({ timeout: 20_000 });

    // Selection is a mode: the toggle turns the list into a picker, then a click
    // anywhere on a row selects it.
    await page.getByTestId('tasks-select-mode').click();
    await page.getByTestId(`task-row-${first.id}`).click();
    await page.getByTestId(`task-row-${second.id}`).click();

    // The selected row is veiled and carries a green tick.
    await expect(page.getByTestId(`task-selected-${first.id}`)).toBeVisible();

    const bar = page.getByTestId('tasks-bulk-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('2 مورد');

    await page.getByTestId('tasks-bulk-status').selectOption('COMPLETED');
    await page.getByTestId('tasks-bulk-apply').click();
    await expect(page.getByText('وضعیت 2 وظیفه تغییر کرد.')).toBeVisible({ timeout: 15_000 });

    const after = await request.get(`${API}/tasks/${first.id}`, { headers: auth(current.token) });
    expect((await after.json()).data.status).toBe('COMPLETED');

    // The mode ends after an action; turn it on again and delete.
    await expect(page.getByTestId('tasks-bulk-bar')).toHaveCount(0);
    await page.getByTestId('tasks-select-mode').click();
    await page.getByTestId(`task-row-${first.id}`).click();
    await page.getByTestId(`task-row-${second.id}`).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTestId('tasks-bulk-delete').click();
    await expect(page.getByText('2 وظیفه حذف شد.')).toBeVisible({ timeout: 15_000 });

    const gone = await request.get(`${API}/tasks/${first.id}`, { headers: auth(current.token) });
    expect(gone.status()).toBe(404);
  });

  test('select-all ticks every visible task', async ({ page, request }) => {
    const stamp = Date.now();
    await createTask(request, current.token, `همه یک ${stamp}`);
    await createTask(request, current.token, `همه دو ${stamp}`);

    await page.goto('/tasks');
    await expect(page.getByTestId('tasks-select-mode')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('tasks-select-mode').click();
    await page.getByTestId('tasks-select-all').click();
    await expect(page.getByTestId('tasks-bulk-bar')).toContainText('مورد');

    const veiled = await page.locator('[data-testid^="task-selected-"]').count();
    expect(veiled).toBeGreaterThanOrEqual(2);
  });

  test('notes can be selected, moved to a folder and deleted in bulk', async ({ page, request }) => {
    const stamp = Date.now();
    const folder = await request.post(`${API}/notes/folders`, {
      headers: auth(current.token),
      data: { name: `پوشه ${stamp}` },
    });
    const folderId = (await folder.json()).data.id as string;

    const notes = await Promise.all(
      ['الف', 'ب'].map(async (name) => {
        const created = await request.post(`${API}/notes`, {
          headers: auth(current.token),
          data: { title: `یادداشت گروهی ${name} ${stamp}`, content: `متن ${name}`, privacy_level: 'STANDARD' },
        });
        return (await created.json()).data as { id: string };
      }),
    );

    await page.goto('/notes');
    await expect(page.getByTestId(`note-row-${notes[0].id}`)).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('notes-select-mode').click();
    await page.getByTestId(`note-row-${notes[0].id}`).click();
    await page.getByTestId(`note-row-${notes[1].id}`).click();
    await expect(page.getByTestId(`note-selected-${notes[0].id}`)).toBeVisible();

    await page.getByTestId('notes-bulk-folder').selectOption(folderId);
    await page.getByTestId('notes-bulk-apply').click();
    await expect(page.getByText('2 یادداشت منتقل شد.')).toBeVisible({ timeout: 15_000 });

    const listed = await request.get(`${API}/notes?folder_id=${folderId}`, { headers: auth(current.token) });
    const ids = (await listed.json()).data.map((note: { id: string }) => note.id);
    expect(ids.sort()).toEqual([notes[0].id, notes[1].id].sort());

    // And delete them from a fresh selection.
    await expect(page.getByTestId('notes-bulk-bar')).toHaveCount(0);
    await page.getByTestId('notes-select-mode').click();
    await page.getByTestId(`note-row-${notes[0].id}`).click();
    await page.getByTestId(`note-row-${notes[1].id}`).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTestId('notes-bulk-delete').click();
    await expect(page.getByText('2 یادداشت حذف شد.')).toBeVisible({ timeout: 15_000 });
  });

  test('the location section keeps places: add, use, remove', async ({ page, request }) => {
    const place = { name: 'شیراز', country: 'ایران', latitude: 29.61, longitude: 52.53, timezone: 'Asia/Tehran' };
    const saved = await request.post(`${API}/places/saved`, { headers: auth(current.token), data: place });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const row = (await saved.json()).data.find((p: { name: string }) => p.name === 'شیراز');

    await page.goto('/settings?tab=appearance');
    const section = page.getByTestId('location-settings');
    await expect(section).toBeVisible({ timeout: 20_000 });

    // The saved place is listed with its coordinates.
    const item = page.getByTestId(`saved-place-${row.id}`);
    await expect(item).toBeVisible();
    await expect(item).toContainText('شیراز');
    await expect(item).toContainText('29.61');

    // Using it writes the manual location the theme and weather read.
    await page.getByTestId(`saved-place-use-${row.id}`).click();
    await expect(page.getByText('موقعیت مکانی تغییر کرد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('location-current')).toContainText('شیراز');

    // Removing it takes it off the list.
    await page.getByTestId(`saved-place-remove-${row.id}`).click();
    await expect(page.getByText('موقعیت حذف شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`saved-place-${row.id}`)).toHaveCount(0);
  });

  test('a folder can be deleted, and its notes survive without a folder', async ({ page, request }) => {
    const stamp = Date.now();
    const folder = await request.post(`${API}/notes/folders`, {
      headers: auth(current.token),
      data: { name: `پوشهٔ حذف‌شدنی ${stamp}` },
    });
    const folderId = (await folder.json()).data.id as string;
    const note = await request.post(`${API}/notes`, {
      headers: auth(current.token),
      data: { title: `یادداشت داخل پوشه ${stamp}`, content: 'متن', privacy_level: 'STANDARD', folder_id: folderId },
    });
    const noteId = (await note.json()).data.id as string;

    await page.goto('/notes');
    const remove = page.getByTestId(`folder-delete-${folderId}`);
    await expect(remove).toBeVisible({ timeout: 20_000 });

    page.once('dialog', (dialog) => void dialog.accept());
    await remove.click();
    await expect(page.getByText('پوشه حذف شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`folder-delete-${folderId}`)).toHaveCount(0);

    // The note is not deleted with the folder — it just has no folder any more.
    const after = await request.get(`${API}/notes/${noteId}`, { headers: auth(current.token) });
    expect(after.status()).toBe(200);
    expect((await after.json()).data.folder_id).toBeNull();
  });

  test('the year view lists the months of the user calendar in order', async ({ page }) => {
    await page.goto('/calendar');
    await page.getByTestId('cal-view-year').click();

    const months = page.getByTestId('year-months');
    await expect(months).toBeVisible({ timeout: 20_000 });

    const labels = await months.locator('button p:first-child').allInnerTexts();
    expect(labels).toHaveLength(12);
    // Persian calendar, in order: فروردین first, اسفند last — not a Gregorian year
    // relabelled (which started at دی and wrapped).
    expect(labels[0]).toBe('فروردین');
    expect(labels[11]).toBe('اسفند');
    expect(new Set(labels).size).toBe(12);
  });

  test('the location search offers cities with coordinates', async ({ page }) => {
    await page.goto('/settings?tab=appearance');
    const input = page.getByTestId('place-search');
    await expect(input).toBeVisible({ timeout: 20_000 });
    await input.fill('Shiraz');

    const suggestions = page.getByTestId('place-suggestions');
    await expect(suggestions).toBeVisible({ timeout: 20_000 });

    // Either the upstream answered with a city that carries coordinates, or it
    // was unreachable and the picker says so — both are honest outcomes, and the
    // test fails only if it renders neither. Poll: the first paint is the
    // "searching…" state.
    await expect
      .poll(async () => (await suggestions.innerText()).trim(), { timeout: 20_000 })
      .toMatch(/\d+\.\d+\s*,\s*\d+\.\d+|در دسترس نیست|پیدا نشد/);
  });
});