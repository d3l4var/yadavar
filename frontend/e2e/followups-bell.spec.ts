import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Detail follow-ups in the notification bell (route-scripted).
 *
 * A DETAIL_REQUEST notification IS the question card: the bell draws it from the
 * gap its entity_id points at (kind, options, entity title), so the notification
 * list is the place the user answers. An OPEN gap whose notification is gone
 * still renders as an orphan card.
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

function detailNotification(id: string, gapId: string, title: string) {
  return {
    id,
    notification_type: 'DETAIL_REQUEST',
    title,
    body: title,
    entity_type: 'ACTIVITY_GAP',
    entity_id: gapId,
    status: 'SENT',
    scheduled_at: new Date().toISOString(),
  };
}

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

  test('a DETAIL_REQUEST notification renders the question card; a date answer posts an ISO instant and removes it', async ({ page }) => {
    let answered: { value: string } | null = null;
    let open = true;
    await page.route('**/api/v1/notifications**', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: open ? [detailNotification('n-1', 'gap-1', 'این کار چه زمانی انجام شود؟')] : [],
        },
      }),
    );
    await page.route('**/api/v1/agent/followups', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: open
            ? [{ ...baseGap, id: 'gap-1', field: 'when', question_key: 'agent.gapWhen', kind: 'date', options: [] }]
            : [],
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

    await expect(page.getByTestId('notification-item')).toHaveCount(1);
    await expect(page.getByTestId('followup-item')).toHaveCount(1);
    await expect(page.getByTestId('followup-question')).toHaveText('این کار چه زمانی انجام شود؟');
    await expect(page.getByTestId('followup-orphans')).toHaveCount(0);

    await page.getByTestId('followup-date').fill('2026-12-24T09:30');
    await page.getByTestId('followup-save').click();

    await expect(page.getByTestId('followup-item')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('notification-item')).toHaveCount(0);
    expect(answered).not.toBeNull();
    expect(new Date(answered!.value).toISOString()).toBe(answered!.value);
  });

  test('two cards answer with an enum chip and dismiss with the dismiss route', async ({ page }) => {
    const posted: Array<{ path: string; body: unknown }> = [];
    let notifications = [
      detailNotification('n-2', 'gap-2', 'چقدر انرژی لازم دارد؟'),
      detailNotification('n-3', 'gap-3', 'این کار چقدر وقت می‌برد؟'),
    ];
    let gaps: Array<Record<string, unknown>> = [
      { ...baseGap, id: 'gap-2', field: 'energy', question_key: 'agent.gapEnergy', kind: 'enum', options: [{ value: 'LOW' }, { value: 'MEDIUM' }, { value: 'HIGH' }] },
      { ...baseGap, id: 'gap-3', field: 'duration', question_key: 'agent.gapDuration', kind: 'number', options: [{ value: '30' }, { value: '60' }] },
    ];
    await page.route('**/api/v1/notifications**', (route) =>
      route.fulfill({ json: { success: true, data: notifications } }),
    );
    await page.route('**/api/v1/agent/followups', (route) =>
      route.fulfill({ json: { success: true, data: gaps } }),
    );
    await page.route('**/api/v1/agent/followups/gap-2/answer', (route) => {
      posted.push({ path: 'answer', body: route.request().postDataJSON() });
      gaps = gaps.filter((gap) => gap.id !== 'gap-2');
      notifications = notifications.filter((item) => item.entity_id !== 'gap-2');
      return route.fulfill({ json: { success: true, data: { id: 'gap-2', status: 'ANSWERED' } } });
    });
    await page.route('**/api/v1/agent/followups/gap-3/dismiss', (route) => {
      posted.push({ path: 'dismiss', body: route.request().postDataJSON() });
      gaps = gaps.filter((gap) => gap.id !== 'gap-3');
      notifications = notifications.filter((item) => item.entity_id !== 'gap-3');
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
    await expect(page.getByTestId('followup-item')).toHaveCount(0);

    expect(posted).toEqual([
      { path: 'answer', body: { value: 'HIGH' } },
      { path: 'dismiss', body: {} },
    ]);
  });

  test('an OPEN gap without its notification is still reachable as an orphan card', async ({ page }) => {
    await page.route('**/api/v1/notifications**', (route) => route.fulfill({ json: { success: true, data: [] } }));
    await page.route('**/api/v1/agent/followups', (route) =>
      route.fulfill({
        json: {
          success: true,
          data: [{ ...baseGap, id: 'gap-9', field: 'context', question_key: 'agent.gapContext', kind: 'text', options: [] }],
        },
      }),
    );

    await signIn(page);
    await page.goto('/today');
    await page.getByTestId('notification-bell').click();

    await expect(page.getByTestId('followup-orphans')).toBeVisible();
    await expect(page.getByTestId('followup-item')).toHaveCount(1);
    await expect(page.getByTestId('followup-question')).toHaveText('کجا یا در چه موقعیتی انجام می‌شود؟');
    await expect(page.getByTestId('followup-text')).toBeVisible();
  });
});
