import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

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

/**
 * A zone whose local clock is near 08:00.
 *
 * The disruption card only exists when the *user's* day still has hours left in
 * it. Registering with a fixed `Asia/Tehran` made this suite fail between 20:30
 * and 24:00 UTC — Tehran is already at 23:00+, the day has minutes left, nothing
 * can be rebuilt and the card never renders. Picking the zone by the local hour
 * keeps the fixture meaningful at any time of day.
 */
function timezoneWithLocalHour(targetHour = 8): string {
  const now = new Date();
  const hourIn = (timeZone: string) =>
    Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hour12: false }).format(now)) % 24;
  let best = 'UTC';
  let bestDelta = 24;
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const delta = Math.abs(hourIn(zone) - targetHour);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = zone;
    }
  }
  return best;
}

const TZ = timezoneWithLocalHour();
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
  // Eight tests register eight accounts; `/auth/*` allows ten a minute, so the
  // helper waits out a 429 instead of turning a rate limit into a red test.
  return registerAccount(request, {
    api: API,
    prefix: 'e2e-recovery',
    password: PASSWORD,
    timezone: TZ,
    displayName: 'Recovery E2E',
  });
}

/** Capacity is only knowable when a working-hours rule is active. Creating it
 *  active is a single request: the create contract carries `is_active`. */
async function ensureWorkingHours(request: APIRequestContext, token: string) {
  const profile = await request.post(`${API}/calendar/planning-profiles`, {
    headers: auth(token),
    data: {
      name: 'e2e working hours',
      is_active: true,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();
  expect((await profile.json()).data.is_active).toBe(true);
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
  // The hook may have to wait out the 10/min `/auth/*` window (61s) when the
  // suite has already registered accounts; the default 45s would kill it.
  test.describe.configure({ timeout: 150_000 });

  let current: Session;
  let api: APIRequestContext;

  test.beforeEach(async ({ request, page }) => {
    api = request;
    current = await session(request);
    await signIn(page, current);
    await overdueTask(request, current.token);
  });

  test('an off-plan day is reported and a rebuild is proposed before it applies', async ({ page }) => {
    await ensureWorkingHours(api, current.token);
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
    // and it says which planning method shaped it (P2.5)
    await expect(page.getByTestId('recovery-method')).toContainText('بلوک زمانی');

    await page.getByTestId('recovery-approve').click();
    await expect(page.getByText('برنامهٔ جدید اعمال شد.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('recovery-preview')).toHaveCount(0);
  });

  test('rejecting the rebuild changes nothing', async ({ page }) => {
    await ensureWorkingHours(api, current.token);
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

  test('working hours can be created from Settings in one click', async ({ page }) => {
    // A brand-new account has a default profile but no WORKING_HOURS rule, so
    // capacity is unknown and the recovery card links to Settings. That link
    // used to be a dead end: Settings could only activate an existing profile.
    await page.goto('/settings?tab=planning');
    const create = page.getByTestId('create-working-hours');
    await expect(create).toBeVisible({ timeout: 20_000 });
    await create.click();

    await expect(page.getByText('ساعت کاری ساخته و فعال شد.')).toBeVisible({ timeout: 20_000 });
    const row = page.getByRole('listitem').filter({ hasText: 'ساعت کاری' }).first();
    await expect(row).toContainText('فعال');

    // With the rule active the day has a known capacity, so the card appears.
    await page.goto('/');
    await expect(page.getByTestId('disruption-card')).toBeVisible({ timeout: 20_000 });
  });

  test('the insight card reports what the engine has learned', async ({ page }) => {
    // Five completions that all took twice the estimate: the model is learned.
    for (let index = 0; index < 5; index += 1) {
      const created = await api.post(`${API}/tasks`, {
        headers: auth(current.token),
        data: { title: `تخمین ${Date.now()}-${index}`, estimated_duration_minutes: 20 },
      });
      const id = (await created.json()).data.id;
      await api.post(`${API}/tasks/${id}/execution-events`, {
        headers: auth(current.token),
        data: { kind: 'STARTED', minutes: 40 },
      });
      await api.post(`${API}/tasks/${id}/execution-events`, {
        headers: auth(current.token),
        data: { kind: 'COMPLETED', minutes: 40 },
      });
    }

    await page.goto('/');
    const card = page.getByTestId('insight-card');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText('2 برابر');
    await expect(card).toContainText('بیشتر کارها را بین');
  });

  test('the insight card stays quiet without history', async ({ page }) => {
    // One overdue task is not a pattern: an empty card is better than a guess.
    await page.goto('/');
    await expect(page.getByTestId('disruption-card')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('insight-card')).toHaveCount(0);
  });

  test('the planning method can be chosen in Settings', async ({ page }) => {
    // A method used to be a row nobody read; now choosing one is a PATCH that
    // replaces the profile's method list.
    await page.goto('/settings?tab=planning');
    const picker = page.getByTestId('method-picker');
    await expect(picker).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('method-select').selectOption('MIT');
    await expect(picker).toContainText('مهم‌ترین کارها');
    await page.getByTestId('save-method').click();

    await expect(page.getByText('روش برنامه‌ریزی ذخیره شد.')).toBeVisible({ timeout: 20_000 });
    const row = page.getByRole('listitem').filter({ hasText: 'پیش‌فرض' }).first();
    await expect(row).toContainText('MIT');
  });

  test('the disruption card fits a phone', async ({ page }) => {
    await ensureWorkingHours(api, current.token);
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