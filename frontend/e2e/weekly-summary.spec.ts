import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * v0.38 (B) — weekly summary + read-aloud.
 *
 * The card lives in the review area of the tasks page. The narrative comes from
 * the API as message_key + params, so the assertion is on the rendered Persian
 * sentence, not on a client-side string. speechSynthesis is stubbed in the page
 * so the read-aloud button can be asserted without audio.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eWeekly12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar.lang', 'fa');
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    const w = window as unknown as { __spoken?: string[] };
    w.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (utterance: SpeechSynthesisUtterance) => {
          w.__spoken?.push(utterance.text);
          utterance.onend?.(new Event('end') as SpeechSynthesisEvent);
        },
        cancel: () => {},
        getVoices: () => [],
      },
    });
  }, current);
}

test.describe('weekly summary (v0.38)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('shows the week from the API and reads it aloud', async ({ page, request }: { page: Page; request: APIRequestContext }) => {
    test.setTimeout(180_000);
    const current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-weekly',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Weekly E2E',
    });
    const auth = { authorization: `Bearer ${current.token}` };
    const task = await request.post(`${API}/tasks`, { headers: auth, data: { title: 'کار خلاصه هفته' } });
    expect(task.ok()).toBeTruthy();
    const taskId = (await task.json()).data.id;
    const completed = await request.post(`${API}/tasks/${taskId}/complete`, { headers: auth, data: {} });
    expect(completed.ok()).toBeTruthy();

    await signIn(page, current);
    await page.goto('/tasks');
    await page.getByTestId('review-toggle').click();

    const card = page.getByTestId('weekly-summary');
    await expect(card).toBeVisible();
    await expect(card).toContainText(/این هفته\s+[۱1]\s+کار تمام شد/);
    await expect(page.getByTestId('weekly-stat-completed')).toContainText('1');

    await page.getByTestId('weekly-read').click();
    const spoken = await page.evaluate(() => (window as unknown as { __spoken?: string[] }).__spoken ?? []);
    expect(spoken.join(' ')).toContain('کار تمام شد');
  });

  test('a quiet week says so instead of zeros', async ({ page, request }: { page: Page; request: APIRequestContext }) => {
    const other = await registerAccount(request, {
      api: API,
      prefix: 'e2e-weekly-quiet',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Weekly Quiet E2E',
    });
    await signIn(page, other);
    await page.goto('/tasks');
    await page.getByTestId('review-toggle').click();
    await expect(page.getByTestId('weekly-summary')).toContainText('این هفته چیزی ثبت نشده');
  });
});
