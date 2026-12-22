import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Detail follow-ups in the notification bell (route-scripted).
 *
 * The sweep (backend e2e) creates the gaps; here the question cards are served
 * by page.route so the test pins the bell's half: the question renders, a date
 * answer posts an ISO instant, an enum answer posts the value, and dismissing
 * posts the dismiss route.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eFollowup12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const baseGap = {
  entity_type: 'TASK',
  entity_id: '22222222-2222-4222-8222-222222222222',
  entity_title: 'کار خرید نان',
  source: 'SWEEP',
  asked_at: new Date().toISOString(),
};

test.describe('detail follow-ups in the bell', () => {
  test.describe.configure({ timeout: 60_000 });
  let session: Session;

  test.beforeAll(async ({ request }) => {
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-followup',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Followup E2E',
    });
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('a date question posts an ISO instant and leaves the list', async ({ page }) => {
    let answered: { value: string } | null = null;
    let open = true;
    await page.route('**/api/v1/agent/followups', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: open ? [{ ...baseGap, id: 'gap-1', field: 'when', question_key: 'agent.gapWhen', kind: 'date', options: [] }] : [],
        },
      }),
    );
    await page.route('**/api/v1/agent/followups/gap-1/answer', (route) => {
      answered = route.request().postDataJSON() as { value: string };
      open = false;
      return route.fulfill({ json: { success: true, data: { id: 'gap-1', status: 'ANSWERED' } } });
    });

    await signIn(page);
    await page.goto('/today');
    await page.getByTestId('notification-bell').click();

    await expect(page.getByTestId('followup-list')).toBeVisible();
    await expect(page.getByTestId('followup-question')).toHaveText('این کار چه زمانی انجام شود؟');
    await page.getByTestId('followup-date').fill('2026-12-24T09:30');
    await page.getByTestId('followup-save').click();

    await expect(page.getByTestId('followup-list')).toHaveCount(0, { timeout: 10_000 });
    expect(answered).not.toBeNull();
    expect(new Date(answered!.value).toISOString()).toBe(answered!.value);
  });

  test('an enum question posts the chosen level, and dismiss posts the dismiss route', async ({ page }) => {
    const posted: Array<{ path: string; body: unknown }> = [];
    let gaps: Array<Record<string, unknown>> = [
      { ...baseGap, id: 'gap-2', field: 'energy', question_key: 'agent.gapEnergy', kind: 'enum', options: [{ value: 'LOW' }, { value: 'MEDIUM' }, { value: 'HIGH' }] },
      { ...baseGap, id: 'gap-3', field: 'duration', question_key: 'agent.gapDuration', kind: 'number', options: [{ value: '30' }, { value: '60' }] },
    ];
    await page.route('**/api/v1/agent/followups', (route) =>
      route.fulfill({ json: { success: true, data: gaps } }),
    );
    await page.route('**/api/v1/agent/followups/gap-2/answer', (route) => {
      posted.push({ path: 'answer', body: route.request().postDataJSON() });
      gaps = gaps.filter((gap) => gap.id !== 'gap-2');
      return route.fulfill({ json: { success: true, data: { id: 'gap-2', status: 'ANSWERED' } } });
    });
    await page.route('**/api/v1/agent/followups/gap-3/dismiss', (route) => {
      posted.push({ path: 'dismiss', body: route.request().postDataJSON() });
      gaps = gaps.filter((gap) => gap.id !== 'gap-3');
      return route.fulfill({ json: { success: true, data: { id: 'gap-3', status: 'DISMISSED' } } });
    });

    await signIn(page);
    await page.goto('/today');
    await page.getByTestId('notification-bell').click();

    await expect(page.getByTestId('followup-item')).toHaveCount(2);
    // options render in the server's order (LOW, MEDIUM, HIGH) with localised labels
    await page.getByTestId('followup-item').nth(0).getByTestId('followup-option').nth(2).click();
    await expect(page.getByTestId('followup-item')).toHaveCount(1);

    await page.getByTestId('followup-item').nth(0).getByTestId('followup-dismiss').click();
    await expect(page.getByTestId('followup-list')).toHaveCount(0);

    expect(posted).toEqual([
      { path: 'answer', body: { value: 'HIGH' } },
      { path: 'dismiss', body: {} },
    ]);
  });
});
