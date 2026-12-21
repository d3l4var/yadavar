import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * The end-of-day review, from the product.
 *
 * `GET /planning/daily-review` has been building a real answer for a while — what got
 * done, what is open, what is overdue, what tomorrow already owes. The review lives on
 * the tasks page now (the standalone page is gone): the list is the daily surface, the
 * review is the closing ritual, so the toggle button opens the panel and every test
 * below drives the same door a user drives.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eReview12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

/** The review panel is behind a toggle on the tasks page; every test opens it the same way. */
async function openReview(page: import('@playwright/test').Page) {
  await page.goto('/tasks');
  await page.getByTestId('review-toggle').click();
  await expect(page.getByTestId('review-panel')).toBeVisible({ timeout: 20_000 });
}

async function createTask(request: APIRequestContext, token: string, body: Record<string, unknown>): Promise<string> {
  const res = await request.post(`${API}/tasks`, { headers: { authorization: `Bearer ${token}` }, data: body });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).data.id;
}

test.describe('daily review', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-review',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Review E2E',
    });
  });

  test('counts the account’s own work, not a placeholder', async ({ page, request }) => {
    await createTask(request, current.token, { title: 'کار باز برای بازبینی' });

    await signIn(page, current);
    await openReview(page);

    await expect(page.getByTestId('review-summary')).toBeVisible({ timeout: 20_000 });
    // One open task, nothing completed, nothing overdue.
    await expect(page.getByTestId('review-stat-open')).toContainText('1');
    await expect(page.getByTestId('review-stat-completed')).toContainText('0');
    await expect(page.getByTestId('review-task').first()).toContainText('کار باز برای بازبینی');
  });

  test('a decision is only sent when the user records it, and it takes effect', async ({ page, request }) => {
    const title = `تصمیم ${Date.now()}`;
    const id = await createTask(request, current.token, { title });

    await signIn(page, current);
    await openReview(page);
    await expect(page.getByTestId('review-decisions')).toBeVisible({ timeout: 20_000 });

    const row = page.getByTestId('review-task').filter({ hasText: title });
    await expect(row).toBeVisible();

    // Choosing is not acting: nothing is sent yet, so the button is the only commit.
    await row.getByTestId('review-drop').click();
    await expect(row.getByTestId('review-drop')).toHaveAttribute('aria-pressed', 'true');

    const before = await request.get(`${API}/tasks/${id}`, { headers: { authorization: `Bearer ${current.token}` } });
    expect((await before.json()).data.status).not.toBe('CANCELED');

    await page.getByTestId('review-submit').click();

    // The button goes back to "record 0" once the decisions are sent, so the proof has to
    // be the task itself, not the button's state.
    await expect
      .poll(
        async () => {
          const res = await request.get(`${API}/tasks/${id}`, { headers: { authorization: `Bearer ${current.token}` } });
          return (await res.json()).data.status;
        },
        { timeout: 20_000 },
      )
      .toBe('CANCELED');
  });

  test('clicking the same choice twice takes the decision back', async ({ page, request }) => {
    await createTask(request, current.token, { title: `بازگشت ${Date.now()}` });

    await signIn(page, current);
    await openReview(page);
    await expect(page.getByTestId('review-decisions')).toBeVisible({ timeout: 20_000 });

    const row = page.getByTestId('review-task').first();
    await row.getByTestId('review-postpone').click();
    await expect(page.getByTestId('review-submit')).toBeEnabled();
    await row.getByTestId('review-postpone').click();
    // Nothing chosen, so nothing to record.
    await expect(page.getByTestId('review-submit')).toBeDisabled();
  });

  test('an account with nothing open is told so instead of shown an empty list', async ({ page }) => {
    const quiet = await registerAccount(page.request, {
      api: API,
      prefix: 'e2e-reviewquiet',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
    });
    await signIn(page, quiet);
    await openReview(page);

    await expect(page.getByTestId('review-nothing-to-decide')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('review-tomorrow-empty')).toBeVisible();
  });
});
