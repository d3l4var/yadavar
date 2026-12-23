import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Settings is five tabs, and the planning tab is where profiles are shaped:
 * create a profile, pick its method, set the autonomy of each change, save it.
 * The AI workbench lives with the notes now; the brochure cards and the AI
 * activity report left the page.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eSettings12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (session: Session) => ({ authorization: `Bearer ${session.token}` });

test.describe('settings tabs and planning profiles', () => {
  test.describe.configure({ timeout: 60_000 });
  let session: Session;
  let profileName: string;

  test.beforeAll(async ({ request }) => {
    // auth.register allows 10/minute per IP; the suite shares that budget across
    // specs, and registerAccount waits out one 429 window — give the hook room.
    test.setTimeout(150_000);
    profileName = `هفته‌های پرکار ${Math.floor(Math.random() * 1e5)}`;
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-settings',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Settings E2E',
    });
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('the five tabs switch panels and the tab is linkable', async ({ page }) => {
    await signIn(page);
    await page.goto('/settings');

    await expect(page.getByTestId('settings-tabs')).toBeVisible();
    for (const id of ['account', 'planning', 'assistant', 'appearance', 'integrations']) {
      await expect(page.getByTestId(`settings-tab-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId('settings-panel-account')).toBeVisible();
    await expect(page.getByTestId('settings-tab-account')).toHaveAttribute('aria-selected', 'true');

    await page.getByTestId('settings-tab-planning').click();
    await expect(page.getByTestId('settings-panel-planning')).toBeVisible();
    await expect(page.getByTestId('planning-profiles')).toBeVisible();
    await expect(page.getByTestId('ranking-weights')).toBeVisible();
    await expect(page).toHaveURL(/tab=planning/);

    await page.getByTestId('settings-tab-assistant').click();
    await expect(page.getByTestId('ai-settings')).toBeVisible();

    await page.getByTestId('settings-tab-appearance').click();
    await expect(page.getByTestId('settings-panel-appearance')).toBeVisible();

    await page.getByTestId('settings-tab-integrations').click();
    await expect(page.getByTestId('webhooks-settings')).toBeVisible();
  });

  test('a new planning profile can be created with a method and autonomy levels, then edited and persisted', async ({
    page,
    request,
  }) => {
    await signIn(page);
    await page.goto('/settings?tab=planning');

    await page.getByTestId('create-profile').click();
    await expect(page.getByTestId('new-profile-form')).toBeVisible();
    await page.getByTestId('new-profile-name').fill(profileName);
    await page.getByTestId('new-profile-method').selectOption('ENERGY_BASED');
    await page.getByTestId('new-autonomy-TASK_SPLIT').selectOption('AUTO');
    await page.getByTestId('new-profile-submit').click();

    await expect(page.getByText('پروفایل ساخته شد.')).toBeVisible({ timeout: 15_000 });
    const created = page.getByTestId('planning-profiles').locator('li button').filter({ hasText: profileName }).first();
    await expect(created).toBeVisible();
    await expect(created).toContainText('بر اساس انرژی');

    // Edit the autonomy of the new profile and save.
    await expect(page.getByTestId('profile-name-input')).toHaveValue(profileName);
    await page.getByTestId('autonomy-select-DELETE').selectOption('FORBIDDEN');
    await page.getByTestId('save-autonomy').click();
    await expect(page.getByText('قواعد اختیار ذخیره شد.')).toBeVisible({ timeout: 15_000 });

    // Persisted on the server, not just in the form.
    const profiles = await request.get(`${API}/calendar/planning-profiles`, { headers: auth(session) });
    const list = (await profiles.json()).data as Array<{
      id: string;
      name: string;
      methods?: Array<{ method_type: string; is_enabled: boolean }>;
      autonomy_policies?: Array<{ change_type: string; autonomy_level: string }>;
    }>;
    const mine = list.find((profile) => profile.name === profileName);
    expect(mine).toBeTruthy();
    expect(mine!.methods?.some((entry) => entry.is_enabled && entry.method_type === 'ENERGY_BASED')).toBe(true);
    expect(mine!.autonomy_policies).toEqual(
      expect.arrayContaining([
        { change_type: 'TASK_SPLIT', autonomy_level: 'AUTO' },
        { change_type: 'DELETE', autonomy_level: 'FORBIDDEN' },
        { change_type: 'PROTECTED_CHANGE', autonomy_level: 'FORBIDDEN' },
      ]),
    );

    // A reload keeps the saved rules.
    await page.reload();
    await page.getByTestId('planning-profiles').locator('li button').filter({ hasText: profileName }).first().click();
    await expect(page.getByTestId('autonomy-select-DELETE')).toHaveValue('FORBIDDEN');
    await expect(page.getByTestId('autonomy-select-PROTECTED_CHANGE')).toHaveValue('FORBIDDEN');

    // The spare profile can be deleted from its editor; the active one cannot.
    await expect(page.getByTestId('delete-profile')).toBeVisible();
    await page.getByTestId('delete-profile').click();
    await expect(page.getByTestId('profile-delete-confirm')).toBeVisible();
    await page.getByTestId('profile-delete-confirm').click();
    await expect(page.getByText('پروفایل حذف شد.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('planning-profiles').locator('li button').filter({ hasText: profileName })).toHaveCount(0);

    await page.getByTestId('planning-profiles').locator('li button').filter({ hasText: 'پیش‌فرض' }).first().click();
    await expect(page.getByTestId('profile-name-input')).toHaveValue('پیش‌فرض');
    await expect(page.getByTestId('delete-profile')).toHaveCount(0);
  });

  test('the removed sections are gone from Settings and the workbench lives on the notes page', async ({ page }) => {
    await signIn(page);
    await page.goto('/settings');

    await expect(page.getByTestId('ai-workbench')).toHaveCount(0);
    await expect(page.getByTestId('audit-log-panel')).toHaveCount(0);
    await expect(page.getByText('چه کاری انجام می‌دهد')).toHaveCount(0);
    await expect(page.getByText('مرزها')).toHaveCount(0);

    await page.goto('/notes');
    await expect(page.getByTestId('ai-workbench')).toBeVisible({ timeout: 15_000 });
  });
});
