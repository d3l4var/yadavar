import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * C-008 — compare plans.
 *
 * The planning tab can show what each method would do with today's tasks and
 * free time, side by side, without saving anything. A profile with no method
 * chosen compares all six.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2ePlanCompare123!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (session: Session) => ({ authorization: `Bearer ${session.token}`, 'content-type': 'application/json' });

test.describe('plan comparison (C-008)', () => {
  test('the planning tab compares the methods side by side', async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-compare',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Compare E2E',
    });

    const days = Object.fromEntries(
      ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, [{ start: '00:00', end: '23:59' }]]),
    );
    const profile = await request.post(`${API}/calendar/planning-profiles`, {
      headers: auth(session),
      data: {
        name: 'ساعت کاری',
        is_active: true,
        rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days, daily_max_minutes: 1440 } }],
      },
    });
    expect(profile.ok(), await profile.text()).toBeTruthy();

    for (const title of ['کار اول', 'کار دوم', 'کار سوم']) {
      const created = await request.post(`${API}/tasks`, {
        headers: auth(session),
        data: { title, estimated_duration_minutes: 30 },
      });
      expect(created.ok(), await created.text()).toBeTruthy();
    }

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto('/settings?tab=planning');
    const card = page.getByTestId('plan-compare');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.getByTestId('plan-compare-run').click();

    // Every method gets a row; MIT and FLEXIBLE are always among them.
    await expect(card.getByTestId('plan-compare-MIT')).toBeVisible({ timeout: 20_000 });
    await expect(card.getByTestId('plan-compare-FLEXIBLE')).toBeVisible();
    await expect(card.getByTestId('plan-compare-count-MIT')).toContainText('کار');

    // Nothing is saved: the compare call leaves no change set behind.
    const sets = await request.get(`${API}/planning/change-sets`, { headers: auth(session) });
    expect((await sets.json()).data).toEqual([]);
  });
});
