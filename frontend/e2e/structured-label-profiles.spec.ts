import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eStructuredLabels12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}
const auth = (session: Session) => ({ authorization: `Bearer ${session.token}` });
const jsonHeaders = (session: Session) => ({ ...auth(session), 'content-type': 'application/json' });

test.describe('structured label profiles', () => {
  test.describe.configure({ timeout: 120_000 });
  const stamp = Date.now();
  let session: Session;
  let learningLabelId = '';
  let exerciseLabelId = '';

  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-structured-labels',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Structured Labels E2E',
    });
    const headers = jsonHeaders(session);
    const templates = await request.get(`${API}/labels/templates`, { headers: auth(session) });
    expect(templates.ok()).toBeTruthy();
    expect((await templates.json()).data.map((item: { key: string }) => item.key).sort())
      .toEqual(['exercise', 'food', 'healthcare', 'learning']);

    for (const key of ['learning', 'healthcare', 'exercise', 'food']) {
      const response = await request.post(`${API}/labels/templates/${key}/instantiate`, { headers });
      expect(response.ok()).toBeTruthy();
      const payload = (await response.json()).data;
      expect(payload.label.template_key).toBe(key);
      if (key === 'learning') learningLabelId = payload.label.id;
      if (key === 'exercise') exerciseLabelId = payload.label.id;
    }
  });

  async function signIn(page: import('@playwright/test').Page) {
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar.lang', 'fa');
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);
  }

  test('profile preferences persist, explicit null clears, and assignments remain independent', async ({ request }) => {
    const headers = jsonHeaders(session);
    const profileUrl = `${API}/labels/${learningLabelId}/profile`;

    const saved = await request.put(profileUrl, {
      headers,
      data: { education_level: 'university', field: 'physics', languages: ['fa', 'en'], study_formats: ['reading', 'practice'] },
    });
    expect(saved.ok()).toBeTruthy();
    const reloaded = await request.get(profileUrl, { headers: auth(session) });
    expect(reloaded.ok()).toBeTruthy();
    expect((await reloaded.json()).data.preferences).toMatchObject({
      education_level: 'university',
      field: 'physics',
      languages: ['fa', 'en'],
      study_formats: ['reading', 'practice'],
    });

    const cleared = await request.put(profileUrl, { headers, data: { field: null } });
    expect(cleared.ok()).toBeTruthy();
    const afterClear = await request.get(profileUrl, { headers: auth(session) });
    expect((await afterClear.json()).data.preferences).toEqual({
      education_level: 'university',
      languages: ['fa', 'en'],
      study_formats: ['reading', 'practice'],
    });

    const task = await request.post(`${API}/tasks`, { headers, data: { title: `کار مستقل از پروفایل ${stamp}` } });
    expect(task.ok()).toBeTruthy();
    const taskId = (await task.json()).data.id;
    const assigned = await request.post(`${API}/labels/${learningLabelId}/assign`, {
      headers,
      data: { entity_type: 'TASK', entity_id: taskId },
    });
    expect(assigned.ok()).toBeTruthy();

    const entities = await request.get(`${API}/labels/${learningLabelId}/entities?entity_type=TASK`, {
      headers: auth(session),
    });
    expect(entities.ok()).toBeTruthy();
    expect((await entities.json()).data.entities.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: taskId }),
    ]));
    const unchangedProfile = await request.get(profileUrl, { headers: auth(session) });
    expect((await unchangedProfile.json()).data.preferences).toEqual({
      education_level: 'university',
      languages: ['fa', 'en'],
      study_formats: ['reading', 'practice'],
    });
  });

  test('structured profile editor is available from the selected label and remains progressively disclosed', async ({ page }) => {
    await signIn(page);
    await page.goto('/labels');
    const labelCard = page.getByTestId(`label-card-${learningLabelId}`);
    await expect(labelCard).toBeVisible();
    await labelCard.click();

    const editor = page.getByTestId('structured-label-profile');
    await expect(editor).toBeVisible();
    const disclosure = editor.locator('summary');
    await expect(disclosure).toBeVisible();
    await disclosure.click();
    await expect(editor.getByRole('button', { name: /ذخیره تغییرات|Save changes/i })).toBeVisible();
    await expect(editor.getByLabel('سطح تحصیلات')).toBeVisible();
  });
  test('unsaved profile edits never carry across selected labels', async ({ page }) => {
    await signIn(page);
    await page.goto('/labels');

    const learningCard = page.getByTestId(`label-card-${learningLabelId}`);
    await expect(learningCard).toBeVisible();
    await learningCard.click();

    const learningEditor = page.getByTestId('structured-label-profile');
    await expect(learningEditor).toBeVisible();
    await learningEditor.locator('summary').click();
    await learningEditor.getByLabel('سطح تحصیلات').fill('draft-only');

    // The label detail is a modal; close it before selecting another card.
    // The modal unmounts the editor, and the next selection must start clean.
    await page.keyboard.press('Escape');
    await expect(learningEditor).toHaveCount(0);

    const exerciseCard = page.getByTestId(`label-card-${exerciseLabelId}`);
    await expect(exerciseCard).toBeVisible();
    await exerciseCard.click();

    const exerciseEditor = page.getByTestId('structured-label-profile');
    await expect(exerciseEditor).toBeVisible();
    await exerciseEditor.locator('summary').click();
    await expect(exerciseEditor.getByLabel('سطح تجربه')).toBeVisible();
    await expect(exerciseEditor.getByRole('button', { name: /ذخیره تغییرات|Save changes/i })).toBeDisabled();
  });

});
