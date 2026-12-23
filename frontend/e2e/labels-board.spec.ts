import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Labels board — families as cards, labels as rows with colour, usage and
 * description; search and family filter narrow the board; a label can be
 * created (with a live preview), edited and deleted from the board.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eLabels12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}
const auth = (session: Session) => ({ authorization: `Bearer ${session.token}` });

test.describe('labels board', () => {
  test.describe.configure({ timeout: 90_000 });
  const stamp = Date.now();
  const subjectName = `موضوع آزمون ${stamp}`;
  const projectName = `پروژه آزمون ${stamp}`;
  let session: Session;
  let subjectId = '';

  test.beforeAll(async ({ request }) => {
    // auth.register allows 10/minute per IP; the suite shares that budget.
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-labels',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Labels E2E',
    });
    const headers = { ...auth(session), 'content-type': 'application/json' };
    const subject = await request.post(`${API}/labels`, {
      headers,
      data: { name: subjectName, family: 'SUBJECT', color: '#2563eb', description: 'توضیح آزمون' },
    });
    expect(subject.ok()).toBeTruthy();
    subjectId = (await subject.json()).data.id;
    const project = await request.post(`${API}/labels`, {
      headers,
      data: { name: projectName, family: 'PROJECT', color: '#dc2626' },
    });
    expect(project.ok()).toBeTruthy();

    const task = await request.post(`${API}/tasks`, { headers, data: { title: `کار لیبل‌دار ${stamp}` } });
    const taskId = (await task.json()).data.id;
    const assigned = await request.post(`${API}/labels/${subjectId}/assign`, {
      headers,
      data: { entity_type: 'TASK', entity_id: taskId },
    });
    expect(assigned.ok()).toBeTruthy();
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('families render as cards with colour, usage and description; search and filter narrow the board', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/labels');

    await expect(page.getByTestId('label-stats')).toBeVisible();
    await expect(page.getByTestId('label-stat-total')).toContainText(/[۲2]/);

    const subjectCard = page.getByTestId('label-family-SUBJECT');
    const projectCard = page.getByTestId('label-family-PROJECT');
    await expect(subjectCard).toBeVisible();
    await expect(projectCard).toBeVisible();

    // The label row carries its name, description and usage count.
    await expect(subjectCard.getByText(subjectName)).toBeVisible();
    await expect(subjectCard.getByText('توضیح آزمون')).toBeVisible();
    await expect(subjectCard.getByTestId(`label-usage-${subjectId}`)).toContainText(/[۱1]/);
    await expect(projectCard.getByText(projectName)).toBeVisible();

    // Search narrows the board.
    await page.getByTestId('label-search').fill(projectName);
    await expect(projectCard).toBeVisible();
    await expect(subjectCard).toHaveCount(0);
    await page.getByTestId('label-search').fill('');
    await expect(subjectCard).toBeVisible();

    // Family filter narrows the board too.
    await page.getByTestId('family-filter-SUBJECT').click();
    await expect(subjectCard).toBeVisible();
    await expect(projectCard).toHaveCount(0);
    await page.getByTestId('family-filter-ALL').click();
    await expect(projectCard).toBeVisible();
  });

  test('a label is created with a live preview, then edited and deleted from its row', async ({ page, request }) => {
    const name = `آزمایش ساخت ${stamp}`;
    const editedName = `${name} ویرایش‌شده`;
    await signIn(page);
    await page.goto('/labels');

    await page.getByRole('button', { name: 'لیبل', exact: true }).first().click();
    await page.getByTestId('label-name').fill(name);
    await page.getByTestId('label-family').selectOption('CUSTOM');
    await page.getByTestId('label-color').fill('#0ea5e9');
    await page.getByTestId('label-description').fill('ساخته‌شده در آزمون');

    // The preview shows what the label will look like before it exists.
    const preview = page.getByTestId('label-preview');
    await expect(preview).toContainText(name);
    await expect(preview).toContainText('ساخته‌شده در آزمون');

    await page.getByRole('button', { name: 'ثبت', exact: true }).click();
    await expect(page.getByText('لیبل ساخته شد.')).toBeVisible({ timeout: 15_000 });

    const customCard = page.getByTestId('label-family-CUSTOM');
    await expect(customCard).toBeVisible();
    await expect(customCard.getByText(name)).toBeVisible();
    await expect(customCard.getByText('۰ مورد')).toBeVisible();

    // Edit from the row: rename and change the colour.
    const row = customCard.locator('li').filter({ hasText: name }).first();
    await row.locator('[data-testid^="label-edit-"]').click();
    await expect(page.getByText('ویرایش لیبل')).toBeVisible();
    await expect(page.getByTestId('label-name')).toHaveValue(name);
    await expect(page.getByTestId('label-description')).toHaveValue('ساخته‌شده در آزمون');
    await page.getByTestId('label-name').fill(editedName);
    await page.getByTestId('label-color').fill('#10b981');
    await page.getByRole('button', { name: 'ثبت', exact: true }).click();
    await expect(page.getByText('لیبل ویرایش شد.')).toBeVisible({ timeout: 15_000 });
    await expect(customCard.getByText(editedName)).toBeVisible();

    const listed = await request.get(`${API}/labels`, { headers: auth(session) });
    const persisted = ((await listed.json()).data as Array<{ id: string; name: string; color: string | null; description: string | null }>).find(
      (label) => label.name === editedName,
    );
    expect(persisted).toBeTruthy();
    expect(persisted!.color?.toLowerCase()).toBe('#10b981');
    expect(persisted!.description).toBe('ساخته‌شده در آزمون');

    // Delete from the row (the confirm dialog names the label).
    const editedRow = customCard.locator('li').filter({ hasText: editedName }).first();
    await editedRow.locator('[data-testid^="label-delete-"]').click();
    await expect(page.getByText(/برگشت‌پذیر نیست/)).toBeVisible();
    await page.getByTestId('label-delete-confirm').click();
    await expect(page.getByText('لیبل حذف شد.')).toBeVisible({ timeout: 15_000 });
    await expect(customCard).toHaveCount(0);
  });
});
