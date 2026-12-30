import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * The core experience as one recorded journey (issue #183).
 *
 * Quick Capture → break the task into real steps → schedule it in the calendar →
 * start it from the assist card → interrupt (a PAUSED execution event) → come
 * back through Continue Assist → complete it → close the day in the review
 * panel. Each piece has its own spec; this one proves they are one system: the
 * same task, one history, every surface reading the state the previous step left
 * behind.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eCoreJourney123!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const toLocal = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

async function statusOf(request: APIRequestContext, token: string, id: string): Promise<string> {
  const res = await request.get(`${API}/tasks/${id}`, { headers: auth(token) });
  return (await res.json()).data.status as string;
}

async function eventKinds(request: APIRequestContext, token: string, id: string): Promise<string[]> {
  const res = await request.get(`${API}/tasks/${id}/execution-events`, { headers: auth(token) });
  // API returns newest-first; normalize to chronological order for the lifecycle contract.
  return ((await res.json()).data.events as Array<{ kind: string }>).map((event) => event.kind).reverse();
}

test.describe('core journey — one task through every surface', () => {
  test.describe.configure({ timeout: 180_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-core-journey',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Core Journey E2E',
    });
  });

  test('capture → break down → schedule → start with assist → interrupt → continue → complete → review', async ({ page, request }) => {
    await signIn(page, current);

    // 1. Quick Capture with Ctrl+K, the way a thought arrives.
    await page.goto('/');
    await expect(page.getByText('حافظه بیرونی تو')).toBeVisible({ timeout: 20_000 });
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const title = `سفر هستهٔ تجربه ${Date.now()}`;
    await page.keyboard.press('Control+k');
    const capture = page.getByPlaceholder(/هر چیزی در ذهن داری بنویس/);
    await expect(capture).toBeVisible({ timeout: 10_000 });
    await capture.fill(title);
    await capture.press('Enter');
    await expect(capture).toBeHidden({ timeout: 10_000 });

    // Today answers «what matters now»: the captured task is the next action,
    // named on the card — not a feature list.
    await page.reload();
    await expect(page.getByTestId('next-action-card')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('next-action-title')).toContainText(title, { timeout: 20_000 });

    const listed = await request.get(`${API}/tasks?limit=100`, { headers: auth(current.token) });
    const task = ((await listed.json()).data as Array<{ id: string; title: string }>).find((row) => row.title === title);
    expect(task?.id, 'the captured task is listed').toBeTruthy();
    const taskId = task!.id;

    // 2. Open the task and break it into two real steps.
    await page.goto(`/tasks?task=${taskId}`);
    await expect(page.getByTestId('task-assist-card')).toBeVisible({ timeout: 20_000 });
    const stepInput = page.getByPlaceholder('گام جدید…');
    await stepInput.fill('جمع‌آوری منابع');
    await stepInput.press('Enter');
    // Scoped to the steps list: the assist card also names the proposed step.
    await expect(page.locator('li', { hasText: 'جمع‌آوری منابع' })).toBeVisible({ timeout: 10_000 });
    await stepInput.fill('نوشتن پیش‌نویس');
    await stepInput.press('Enter');
    await expect(page.locator('li', { hasText: 'نوشتن پیش‌نویس' })).toBeVisible({ timeout: 10_000 });

    // The first step is done before the task starts; the second is the real next step.
    const firstStep = page.locator('li', { hasText: 'جمع‌آوری منابع' }).locator('input[type="checkbox"]');
    // The checkbox is controlled: the tick lands after the API round-trip, so click
    // and let the assertion retry instead of check()'s immediate state check.
    await firstStep.click();
    await expect(firstStep).toBeChecked({ timeout: 10_000 });

    // 3. Schedule it in the calendar (start & end mode) — the block is the plan.
    await page.getByTestId('task-schedule-mode-window').click();
    const start = new Date(Date.now() + 5 * 3_600_000);
    start.setMinutes(0, 0, 0);
    await page.getByTestId('task-schedule-start').fill(toLocal(start));
    await page.getByTestId('task-schedule-end').fill(toLocal(new Date(start.getTime() + 45 * 60_000)));
    await page.getByTestId('task-schedule-save').click();
    await expect(page.getByTestId('task-unschedule')).toBeVisible({ timeout: 15_000 });
    expect(await statusOf(request, current.token, taskId)).toBe('SCHEDULED');

    // 4. Start it from the assist card: it proposes the incomplete step, not a generic one.
    await expect(page.getByTestId('task-assist-card')).toContainText('نوشتن پیش‌نویس', { timeout: 20_000 });
    await page.getByRole('button', { name: 'شروع این گام' }).click();
    await expect.poll(() => statusOf(request, current.token, taskId), { timeout: 20_000 }).toBe('IN_PROGRESS');
    expect(await eventKinds(request, current.token, taskId)).toContain('STARTED');

    // 5. Interrupt through the execution-events API: the UI has no pause control in this journey yet.
    // The task remains IN_PROGRESS while its current attempt is paused.
    const paused = await request.post(`${API}/tasks/${taskId}/execution-events`, {
      headers: auth(current.token),
      data: { kind: 'PAUSED' },
    });
    expect(paused.ok(), await paused.text()).toBeTruthy();
    expect(await statusOf(request, current.token, taskId)).toBe('IN_PROGRESS');

    // 6. Come back through Continue Assist: the card names the step to resume.
    await page.reload();
    await expect(page.getByTestId('task-assist-card')).toContainText('نوشتن پیش‌نویس', { timeout: 20_000 });
    await page.getByRole('button', { name: 'ادامه از این گام' }).click();
    await expect.poll(() => eventKinds(request, current.token, taskId), { timeout: 20_000 }).toContain('RESUMED');

    // 7. Complete it from the drawer.
    await page.getByRole('button', { name: 'انجام شد' }).click();
    await expect.poll(() => statusOf(request, current.token, taskId), { timeout: 20_000 }).toBe('COMPLETED');
    const kinds = await eventKinds(request, current.token, taskId);
    expect(kinds).toEqual(['STARTED', 'PAUSED', 'RESUMED', 'COMPLETED']);

    // 8. Close the day: the review panel counts the completed task.
    await page.goto('/tasks');
    await page.getByTestId('review-toggle').click();
    await expect(page.getByTestId('review-panel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('review-stat-completed')).toContainText('1', { timeout: 20_000 });
  });
});
