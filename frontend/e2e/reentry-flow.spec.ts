import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A-010 — Re-entry after quiet days.
 *
 * A user who has not touched anything for a while comes back to a gentle card
 * on Today: «خوش برگشتی», the number of quiet days, and the smallest open tasks
 * as the way back in — no overdue counters, no shame. The card is dismissible
 * for the day and never appears for a brand-new account or one with nothing
 * open.
 *
 * Activity is backdated with SQL (no execution events, tasks created five days
 * ago) because the API has no way to write a past timestamp.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eReentryFlow123!';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(join(ROOT, 'backend/.env'), 'utf8');
  const line = env.split('\n').find((row) => row.startsWith('DATABASE_URL='));
  return line ? line.slice('DATABASE_URL='.length).replace(/^["']|["']$/g, '') : '';
}

function sql(statement: string): void {
  const url = databaseUrl().split('?')[0];
  if (!url) throw new Error('DATABASE_URL is not set — cannot backdate activity');
  execFileSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-q', '-c', statement], { encoding: 'utf8' });
}

test.describe('re-entry after quiet days (A-010)', () => {
  test('a returning user gets the smallest open tasks, and can dismiss the card', async ({ page, request }) => {
    test.setTimeout(120_000);
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-reentry',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Reentry E2E',
    });
    const headers = { authorization: `Bearer ${session.token}` };
    const userId = (session.user as { id?: string } | null)?.id;
    expect(userId, 'the registered account has an id').toBeTruthy();

    const titles = ['کار کوچک', 'کار متوسط', 'کار بزرگ'];
    const minutes = [5, 25, 50];
    const created: Array<{ id: string; title: string }> = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await request.post(`${API}/tasks`, {
        headers,
        data: { title: titles[i], estimated_duration_minutes: minutes[i] },
      });
      expect(res.ok(), await res.text()).toBeTruthy();
      created.push((await res.json()).data);
    }

    // A brand-new account has nothing to re-enter.
    const fresh = await request.get(`${API}/planning/reentry`, { headers });
    expect((await fresh.json()).data.needs_reentry).toBe(false);

    // Five quiet days: every activity is backdated.
    sql(`UPDATE tasks SET created_at = now() - interval '5 days' WHERE user_id = '${userId}'`);

    const report = await request.get(`${API}/planning/reentry`, { headers });
    const body = await report.json();
    expect(body.data.needs_reentry).toBe(true);
    expect(body.data.days_away).toBe(5);
    expect(body.data.last_activity_at).toBeTruthy();
    expect((body.data.suggestions as Array<{ title: string }>).map((row) => row.title)).toEqual(titles);

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto('/');
    const card = page.getByTestId('reentry-card');
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText('خوش برگشتی');
    await expect(card).toContainText('روز از آخرین فعالیتت');
    await expect(card.getByTestId(`reentry-suggestion-${created[0].id}`)).toBeVisible();

    // The suggestion opens the task itself — the door back in.
    await card.getByTestId(`reentry-suggestion-${created[0].id}`).click();
    await expect(page).toHaveURL(new RegExp(`/tasks\\?task=${created[0].id}`));

    // Dismissed for the day: gone now and after a reload.
    await page.goto('/');
    await page.getByTestId('reentry-dismiss').click();
    await expect(page.getByTestId('reentry-card')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('reentry-card')).toHaveCount(0);
  });
});
