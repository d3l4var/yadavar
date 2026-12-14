import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * Links between a user's own things.
 *
 * `entity_relations` has had a complete API -- create, list, delete, typed, with
 * ownership checks -- and no screen showed one. These tests check the two properties
 * that make the panel real rather than decorative: a link created elsewhere shows up
 * here, and both directions are visible (the API only returns relations whose *source*
 * you own, so a note pointing at a task would otherwise be invisible from the task).
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eRelate12345!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

async function create(request: APIRequestContext, token: string, path: string, data: Record<string, unknown>) {
  const res = await request.post(`${API}${path}`, { headers: { authorization: `Bearer ${token}` }, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).data.id as string;
}

test.describe('relations', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }: { request: APIRequestContext }) => {
    test.setTimeout(180_000);
    current = await registerAccount(request, {
      api: API,
      prefix: 'e2e-relate',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Relations E2E',
    });
  });

  test('a link made elsewhere is visible from the task, in either direction', async ({ page, request }) => {
    const taskId = await create(request, current.token, '/tasks', { title: 'کار پیوندی' });
    const noteId = await create(request, current.token, '/notes', { content: 'یادداشت پیوندی' });

    // The note is the source, the task the target: from the task's side this is an
    // *incoming* relation, which is exactly the half a one-directional query would miss.
    const linked = await request.post(`${API}/relations`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: {
        relation_type: 'NOTE_TO_TASK',
        source_entity_type: 'NOTE',
        source_entity_id: noteId,
        target_entity_type: 'TASK',
        target_entity_id: taskId,
      },
    });
    expect(linked.ok(), await linked.text()).toBeTruthy();

    await signIn(page, current);
    await page.goto('/tasks');

    // Open the task in the detail panel.
    await page.getByText('کار پیوندی').first().click();
    const panel = page.getByTestId('relations-panel');
    await expect(panel).toBeVisible({ timeout: 20_000 });

    // The far side is named by its title, not by a UUID.
    await expect(panel.getByTestId('relation-title').first()).toContainText('یادداشت پیوندی');
  });

  test('a link can be created and removed from the panel', async ({ page, request }) => {
    const taskId = await create(request, current.token, '/tasks', { title: `کار میزبان ${Date.now()}` });
    const noteId = await create(request, current.token, '/notes', { content: `یادداشت مقصد ${Date.now()}` });

    await signIn(page, current);
    await page.goto('/tasks');
    await page.getByText(`کار میزبان`, { exact: false }).first().click();

    const panel = page.getByTestId('relations-panel');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByTestId('relations-empty')).toBeVisible();

    await panel.getByTestId('relations-add-toggle').click();
    await panel.getByTestId('relations-target-NOTE').click();
    // A picker, not an id field: pick the note by its name, as a person would.
    await panel.getByTestId('relations-candidate').filter({ hasText: 'یادداشت مقصد' }).first().click();
    await panel.getByTestId('relations-submit').click();

    await expect(panel.getByTestId('relation-row').first()).toBeVisible({ timeout: 20_000 });

    // And it is real: the server has it.
    const list = await request.get(`${API}/relations?source_entity_type=TASK&source_entity_id=${taskId}`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await list.json()).data).toHaveLength(1);

    await panel.getByTestId('relation-remove').first().click();
    await expect(panel.getByTestId('relations-empty')).toBeVisible({ timeout: 20_000 });

    const after = await request.get(`${API}/relations?source_entity_type=TASK&source_entity_id=${taskId}`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect((await after.json()).data).toHaveLength(0);
  });

  test('a task with no links says so instead of showing an empty box', async ({ page, request }) => {
    await create(request, current.token, '/tasks', { title: `کار تنها ${Date.now()}` });

    await signIn(page, current);
    await page.goto('/tasks');
    await page.getByText('کار تنها', { exact: false }).first().click();

    await expect(page.getByTestId('relations-empty')).toBeVisible({ timeout: 20_000 });
  });
});
