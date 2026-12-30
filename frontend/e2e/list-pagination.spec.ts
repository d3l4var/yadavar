import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * List pagination (#123 P2).
 *
 * `GET /tasks` and `GET /notes` documented `cursor` and `meta.pagination` in
 * the OpenAPI contract but ignored the cursor and returned no meta, and the two
 * pages asked for `limit: 100` with no way to reach row 101 — a user with more
 * than a hundred tasks simply could not see the rest. This spec proves the
 * contract now holds end to end: the API reports has_more + a cursor, following
 * the cursor returns the tail, and the list's "load more" button renders it.
 *
 * The 101 rows per list are seeded with SQL instead of 202 POSTs: the per-IP
 * request ceiling (100/min) would throttle the seeding, and what is under test
 * here is the read path. All rows share one created_at on purpose — the id
 * tie-break is what makes the cursor page stable in that case.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eListPagination123!';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(join(ROOT, 'backend/.env'), 'utf8');
  const line = env.split('\n').find((row) => row.startsWith('DATABASE_URL='));
  return line ? line.slice('DATABASE_URL='.length).replace(/^["']|["']$/g, '') : '';
}

function sql(statement: string): void {
  // libpq rejects Prisma's ?schema=public parameter.
  const url = databaseUrl().split('?')[0];
  if (!url) throw new Error('DATABASE_URL is not set — cannot seed pagination rows');
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-q', '-c', statement], { encoding: 'utf8' });
}

test.describe('list pagination — the contract the lists promised', () => {
  test('tasks and notes past the first 100 rows are reachable', async ({ page, request }) => {
    test.setTimeout(180_000);
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-pagination',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Pagination E2E',
    });
    const headers = { authorization: `Bearer ${session.token}` };
    const userId = (session.user as { id?: string } | null)?.id;
    expect(userId, 'the registered account has an id').toBeTruthy();

    sql(`INSERT INTO tasks (user_id, title) SELECT '${userId}', 'وظیفه ' || g FROM generate_series(1, 101) g`);
    sql(`INSERT INTO notes (user_id, content) SELECT '${userId}', 'یادداشت ' || g FROM generate_series(1, 101) g`);

    // ---- API contract -------------------------------------------------------
    const firstTasks = await request.get(`${API}/tasks?limit=100`, { headers });
    const firstTasksBody = await firstTasks.json();
    expect(firstTasksBody.data).toHaveLength(100);
    expect(firstTasksBody.meta.pagination.has_more).toBe(true);
    expect(firstTasksBody.meta.pagination.cursor).toBeTruthy();

    const restTasks = await request.get(
      `${API}/tasks?limit=100&cursor=${encodeURIComponent(firstTasksBody.meta.pagination.cursor)}`,
      { headers },
    );
    const restTasksBody = await restTasks.json();
    expect(restTasksBody.data).toHaveLength(1);
    expect(restTasksBody.meta.pagination.has_more).toBe(false);
    expect(restTasksBody.meta.pagination.cursor).toBeNull();

    // No row is repeated or lost across the two pages.
    const firstIds = new Set((firstTasksBody.data as Array<{ id: string }>).map((row) => row.id));
    const restIds = (restTasksBody.data as Array<{ id: string }>).map((row) => row.id);
    expect(restIds.filter((id) => firstIds.has(id))).toEqual([]);

    const firstNotes = await request.get(`${API}/notes?limit=100`, { headers });
    const firstNotesBody = await firstNotes.json();
    expect(firstNotesBody.data).toHaveLength(100);
    expect(firstNotesBody.meta.pagination.has_more).toBe(true);

    // ---- the pages ----------------------------------------------------------
    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto('/tasks');
    await expect(page.locator('[data-testid^="task-row-"]').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('[data-testid^="task-row-"]').count()).toBe(100);
    await page.getByTestId('tasks-load-more').click();
    await expect(page.locator('[data-testid^="task-row-"]')).toHaveCount(101, { timeout: 20_000 });
    await expect(page.getByTestId('tasks-load-more')).toHaveCount(0);

    await page.goto('/notes');
    await expect(page.locator('[data-testid^="note-row-"]').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('[data-testid^="note-row-"]').count()).toBe(100);
    await page.getByTestId('notes-load-more').click();
    await expect(page.locator('[data-testid^="note-row-"]')).toHaveCount(101, { timeout: 20_000 });
    await expect(page.getByTestId('notes-load-more')).toHaveCount(0);
  });
});
