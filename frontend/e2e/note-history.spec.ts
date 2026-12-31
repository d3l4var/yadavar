import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * N-001..N-008 — note change history in the note drawer.
 *
 * An edit keeps the previous text, the drawer lists it under «تاریخچهٔ تغییرات»,
 * and restoring puts it back (recording the replaced text first). The effect is
 * asserted through the API, not only through the widget.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eNoteHistory123!';

test.describe('note change history (N-001..N-008)', () => {
  test('an edit is listed in the history and can be restored', async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-note-history',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Note History E2E',
    });
    const headers = { authorization: `Bearer ${session.token}` };

    const created = await request.post(`${API}/notes`, {
      headers,
      data: { title: 'عنوان اول', content: 'متن اول' },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const noteId = (await created.json()).data.id as string;

    const edited = await request.patch(`${API}/notes/${noteId}`, {
      headers,
      data: { content: 'متن دوم' },
    });
    expect(edited.ok(), await edited.text()).toBeTruthy();

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto(`/notes?note=${noteId}`);
    const history = page.getByTestId('note-history');
    await expect(history).toBeVisible({ timeout: 20_000 });
    await expect(history).toContainText('تاریخچهٔ تغییرات');
    const restoreButton = history.locator('[data-testid^="note-revision-restore-"]').first();
    await expect(restoreButton).toBeVisible();
    await expect(history).toContainText('متن اول');

    page.once('dialog', (dialog) => void dialog.accept());
    await restoreButton.click();

    await expect
      .poll(
        async () => {
          const res = await request.get(`${API}/notes/${noteId}`, { headers });
          return (await res.json()).data.content as string;
        },
        { timeout: 15_000 },
      )
      .toBe('متن اول');

    // The replaced text is itself in the history now.
    await page.reload();
    await expect(page.getByTestId('note-history')).toContainText('متن دوم');
  });
});
