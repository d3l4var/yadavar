import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * P3.3 — the per-module switches and the privacy dashboard. They live on the AI
 * page next to the consent switch, not in Settings.
 *
 * The point of these controls is that they are real: a switch that only hides a
 * button is theatre. The test therefore turns one module off, reloads, and checks
 * the server still reports it off — and that the dashboard's numbers come from
 * the account's own data.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eAiCtl12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, { api: API, prefix: 'e2e-aictl', password: PASSWORD, timezone: 'Asia/Tehran', displayName: 'AI Controls E2E' });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('AI module controls', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('consent gates the module switches, and a switch survives a reload', async ({ page, request }) => {
    await page.goto('/settings?tab=assistant');
    const card = page.getByTestId('ai-settings');
    await expect(card).toBeVisible();

    // Consent is off for a fresh account, so the module switches cannot be used.
    await expect(page.getByTestId('ai-consent')).not.toBeChecked();
    const notesSwitch = page.getByTestId('ai-module-NOTES_ANALYSIS');
    await expect(notesSwitch).toBeDisabled();

    await page.getByTestId('ai-consent').check();
    await expect(notesSwitch).toBeEnabled();
    await expect(notesSwitch).toHaveAttribute('aria-checked', 'true');

    await notesSwitch.click();
    await expect(notesSwitch).toHaveAttribute('aria-checked', 'false');

    // Persisted server-side, not just in the component's state.
    const settings = await request.get(`${API}/ai/settings`, { headers: { authorization: `Bearer ${current.token}` } });
    expect(settings.ok()).toBeTruthy();
    expect((await settings.json()).data.modules.NOTES_ANALYSIS).toBe(false);

    await page.reload();
    await expect(page.getByTestId('ai-module-NOTES_ANALYSIS')).toHaveAttribute('aria-checked', 'false');
  });

  test('says whether an external model is in use, and what it would receive', async ({ page }) => {
    await page.goto('/settings?tab=assistant');
    const line = page.getByTestId('ai-external');
    await expect(line).toBeVisible();

    // The line must always say something definite: either "off, no text leaves the
    // server", or the model's name and what it receives. A blank or vague line is the
    // failure this test exists to catch.
    await expect(line).not.toBeEmpty();
    const text = (await line.textContent()) ?? '';
    expect(text).toMatch(/خاموش|deepseek-v4-flash/);
    if (text.includes('خاموش')) expect(text).toContain('هیچ متنی');
  });

  test('the dashboard counts what the account actually holds', async ({ page, request }) => {
    // Two notes, one of them private: the dashboard must report exactly that.
    for (const body of [{ content: 'یادداشت عمومی ' + Date.now() }, { content: 'یادداشت خصوصی ' + Date.now(), privacy_level: 'PRIVATE' }]) {
      const created = await request.post(`${API}/notes`, {
        headers: { authorization: `Bearer ${current.token}` },
        data: body,
      });
      expect(created.ok(), await created.text()).toBeTruthy();
    }

    await page.goto('/settings?tab=assistant');
    const dashboard = page.getByTestId('privacy-dashboard');
    await expect(dashboard).toBeVisible();
    await expect(page.getByTestId('privacy-notes')).toContainText('2');
    await expect(page.getByTestId('privacy-notes')).toContainText('1');
    await expect(page.getByTestId('privacy-reads')).toBeVisible();
    await expect(page.getByTestId('privacy-denials')).toBeVisible();
  });

  test('proactive is its own consent: off here by default, works without master consent, survives a reload', async ({ page, request }) => {
    await page.goto('/settings?tab=assistant');
    await expect(page.getByTestId('ai-proactive')).toBeVisible();

    // Its own switch. Nothing earlier in this file touches it, and the master
    // consent is irrelevant to it: the sweep reads preferences.ai.proactive, so
    // a switch gated on `enabled` here would lie about what the server does.
    const sw = page.getByTestId('ai-proactive-switch');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(sw).toBeEnabled();

    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');

    // Persisted server-side, not just in the component's state.
    const settings = await request.get(`${API}/ai/settings`, { headers: { authorization: `Bearer ${current.token}` } });
    expect(settings.ok()).toBeTruthy();
    expect((await settings.json()).data.proactive).toBe(true);

    await page.reload();
    await expect(page.getByTestId('ai-proactive-switch')).toHaveAttribute('aria-checked', 'true');

    // The promise is on the page, not in a comment: nothing is changed on the
    // user's behalf, and the limits (rules, quiet hours, cap) are spelled out.
    await expect(page.getByTestId('ai-proactive-promise')).not.toBeEmpty();
    await expect(page.getByTestId('ai-proactive')).toContainText('۹۰');
  });
});
