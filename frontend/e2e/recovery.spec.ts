import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * P2.3 — the day went off-plan, and the rebuild is proposed before it is
 * applied. Nothing moves without the user saying yes.
 *
 * Self-contained: the spec registers its own account. Creating overdue tasks
 * and planning profiles in the shared demo account changed the fixture every
 * other spec runs against (21 overdue tasks and 20 profiles had accumulated
 * before this was fixed).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eRecovery123!';
const ALL_DAYS = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, [{ start: '00:00', end: '23:59' }]]),
);

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function session(request: APIRequestContext): Promise<Session> {
  const email = `e2e-recovery-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const registered = await request.post(`${API}/auth/register`, {
    data: { email, password: PASSWORD, display_name: 'Recovery E2E', timezone: 'Asia/Tehran' },
  });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const body = (await registered.json()).data;
  const tokens = body.tokens ?? body;

  // Capacity is only knowable when a working-hours rule is active. Creating it
  // active is a single request: the create contract carries `is_active`.
  const profile = await request.post(`${API}/calendar/planning-profiles`, {
    headers: auth(tokens.access_token),
    data: {
      name: 'e2e working hours',
      is_active: true,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  expect((await profile.json()).data.is_active).toBe(true);

  return { token: tokens.access_token, refreshToken: tokens.refresh_token, user: body.user ?? null };
}

async function overdueTask(request: APIRequestContext, token: string) {
  const created = await request.post(`${API}/tasks`, {
    headers: auth(token),
    data: {
      title: `عقب‌افتاده ${Date.now()}`,
      due_date: new Date(Date.now() - 26 * 3_600_000).toISOString(),
      estimated_duration_minutes: 30,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
}

/** The app keeps its session in localStorage (zustand persist, key `yadavar-auth`). */
async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('recovery', () => {
  let current: Session;

  test.beforeEach(async ({ request, page }) => {
    current = await session(request);
    await signIn(page, current);
    await overdueTask(request, current.token);
  });

  test('an off-plan day is reported and a rebuild is proposed before it applies', async ({ page }) => {
    await page.goto('/');

    const card = page.getByTestId('disruption-card');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('disruption-list').locator('li').first()).toBeVisible();

    // The sentence is translated, not the generic fallback: the API sends a
    // message_key, and a missing locale entry used to hide behind the fallback.
    const firstLine = await page.getByTestId('disruption-list').locator('li').first().innerText();
    expect(firstLine).toMatch(/از موعد/);
    expect(firstLine).not.toContain('یک تغییر در برنامه');

    await page.getByTestId('recovery-rebuild').click();

    const preview = page.getByTestId('recovery-preview');
    await expect(preview).toBeVisible({ timeout: 20_000 });
    const rows = preview.locator('li');
    expect(await rows.count()).toBeGreaterThan(0);
    // each row shows a concrete window, not just a title
    await expect(rows.first()).toContainText(/\d{2}:\d{2}/);

    // nothing has been applied yet: the preview is a proposal
    await expect(page.getByTestId('recovery-approve')).toBeVisible();

    await page.getByTestId('recovery-approve').click();
    await expect(page.getByText('برنامهٔ جدید اعمال شد.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('recovery-preview')).toHaveCount(0);
  });

  test('rejecting the rebuild changes nothing', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('disruption-card')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('recovery-rebuild').click();
    await expect(page.getByTestId('recovery-preview')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('recovery-reject').click();
    await expect(page.getByText('باشه، دست نمی‌زنیم.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('recovery-preview')).toHaveCount(0);
    // the disruption is still there — nothing was fixed behind the user's back
    await expect(page.getByTestId('disruption-card')).toBeVisible();
  });

  test('the disruption card fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('disruption-card')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('recovery-rebuild').click();
    await expect(page.getByTestId('recovery-preview')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal overflow with the recovery preview').toBeLessThanOrEqual(2);
  });
});
