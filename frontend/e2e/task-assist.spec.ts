import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eTaskAssist123!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

async function createTask(request: APIRequestContext, token: string, title: string) {
  const response = await request.post(`${API}/tasks`, {
    headers: auth(token),
    data: { title },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).data;
}

async function openTask(page: Page, id: string) {
  await page.goto(`/tasks?task=${id}`);
  await expect(page.getByTestId('task-assist-card')).toBeVisible({ timeout: 20_000 });
}

test.describe('task initiation and recovery assist', () => {
  test.describe.configure({ timeout: 150_000 });

  let current: Session;

  test.beforeEach(async ({ request, page }) => {
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-task-assist',
      password: PASSWORD,
      timezone: 'Europe/Berlin',
      displayName: 'Task Assist E2E',
    });
    await signIn(page, current);
  });

  test('starts the first incomplete real step and preserves it as the resume point', async ({ page, request }) => {
    const task = await createTask(request, current.token, 'گزارش با گام‌های واقعی');
    const first = await request.post(`${API}/tasks/${task.id}/progress-steps`, {
      headers: auth(current.token), data: { title: 'جمع‌آوری منابع' },
    });
    const second = await request.post(`${API}/tasks/${task.id}/progress-steps`, {
      headers: auth(current.token), data: { title: 'نوشتن پیش‌نویس' },
    });
    expect(first.ok(), await first.text()).toBeTruthy();
    expect(second.ok(), await second.text()).toBeTruthy();
    const firstId = (await first.json()).data.id;
    const secondId = (await second.json()).data.id;
    await request.patch(`${API}/tasks/${task.id}/progress-steps/${firstId}`, {
      headers: auth(current.token), data: { is_completed: true },
    });

    await openTask(page, task.id);
    await expect(page.getByTestId('task-assist-card')).toContainText('نوشتن پیش‌نویس');
    await page.getByRole('button', { name: 'شروع این گام' }).click();

    // The click fires the mutation; the assertion polls the resource instead of
    // racing the request — a single GET right after the click can still read the
    // status from before the transaction committed.
    await expect.poll(async () => {
      const res = await request.get(`${API}/tasks/${task.id}`, { headers: auth(current.token) });
      return (await res.json()).data.status;
    }).toBe('IN_PROGRESS');
    const resume = await request.get(`${API}/tasks/${task.id}/continue-assist`, { headers: auth(current.token) });
    expect((await resume.json()).data.next_action.progress_step_id).toBe(secondId);
  });

  test('dismissing a generated micro-start leaves task status and steps untouched', async ({ page, request }) => {
    const task = await createTask(request, current.token, 'وظیفه بدون گام');
    await openTask(page, task.id);
    await expect(page.getByTestId('task-assist-card')).toContainText('این یک پیشنهاد کوچک است');
    await page.getByRole('button', { name: 'فعلاً نه' }).click();

    const unchanged = await request.get(`${API}/tasks/${task.id}`, { headers: auth(current.token) });
    const data = (await unchanged.json()).data;
    expect(data.status).toBe('INBOX');
    expect(data.progress_steps).toHaveLength(0);
  });

  test('persists a generated micro-start only after the user chooses to start it', async ({ page, request }) => {
    const task = await createTask(request, current.token, 'وظیفه با شروع پیشنهادی');
    await openTask(page, task.id);
    await page.getByRole('button', { name: 'شروع این گام' }).click();

    await expect.poll(async () => {
      const res = await request.get(`${API}/tasks/${task.id}`, { headers: auth(current.token) });
      return (await res.json()).data.status;
    }).toBe('IN_PROGRESS');
    const started = await request.get(`${API}/tasks/${task.id}`, { headers: auth(current.token) });
    const data = (await started.json()).data;
    expect(data.progress_steps).toHaveLength(1);
    expect(data.progress_steps[0].title).toBe('Open the relevant material and identify the first concrete action.');
  });
});
