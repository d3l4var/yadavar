import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * P2.6 — the AI layer, from the user's side.
 *
 * Self-contained: it registers its own account, because consent is a per-user
 * setting and the demo account must not be left with AI switched on.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eAi12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function session(request: APIRequestContext): Promise<Session> {
  const email = `e2e-ai-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const registered = await request.post(`${API}/auth/register`, {
    data: { email, password: PASSWORD, display_name: 'AI E2E', timezone: 'Asia/Tehran' },
  });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const body = (await registered.json()).data;
  const tokens = body.tokens ?? body;
  return { token: tokens.access_token, refreshToken: tokens.refresh_token, user: body.user ?? null };
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

async function createNote(request: APIRequestContext, token: string, privacy: 'PUBLIC' | 'PRIVATE') {
  const created = await request.post(`${API}/notes`, {
    headers: auth(token),
    data: {
      content: 'جلسه با تیم پروژه فردا ساعت ده صبح است. باید گزارش مشتری را آماده کنم.',
      privacy_level: privacy,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return (await created.json()).data.id as string;
}

test.describe('ai', () => {
  let current: Session;

  test.beforeEach(async ({ request, page }) => {
    current = await session(request);
    await signIn(page, current);
  });

  test('consent is off until the user turns it on, then a note can be analysed', async ({ page, request }) => {
    const noteId = await createNote(request, current.token, 'PUBLIC');

    // Off by default: the note page says so instead of offering a button.
    await page.goto(`/notes?note=${noteId}`);
    await expect(page.getByTestId('note-ai')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('note-ai')).toContainText('اجازهٔ هوش مصنوعی');
    await expect(page.getByTestId('analyze-note')).toHaveCount(0);

    // Turning it on is one click on the AI page — the single home for consent.
    await page.goto('/ai');
    const consent = page.getByTestId('ai-consent');
    await expect(consent).toBeVisible({ timeout: 20_000 });
    await expect(consent).not.toBeChecked();
    await consent.check();
    await expect(page.getByText('تحلیل هوشمند روشن شد.')).toBeVisible({ timeout: 20_000 });

    // Now the note offers the analysis, and the summary comes from the text.
    await page.goto(`/notes?note=${noteId}`);
    await page.getByTestId('analyze-note').click();
    const summary = page.getByTestId('ai-summary');
    await expect(summary).toBeVisible({ timeout: 20_000 });
    await expect(summary).toContainText('جلسه با تیم پروژه');

    // The user can take it back.
    await page.getByTestId('purge-analysis').click();
    await expect(page.getByText('تحلیل‌های این یادداشت پاک شدند.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ai-summary')).toHaveCount(0);
  });

  test('a private note never offers analysis', async ({ page, request }) => {
    const noteId = await createNote(request, current.token, 'PRIVATE');
    await page.goto(`/notes?note=${noteId}`);

    const card = page.getByTestId('note-ai');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText('یادداشت خصوصی هرگز تحلیل نمی‌شود');
    await expect(page.getByTestId('analyze-note')).toHaveCount(0);
  });
});
