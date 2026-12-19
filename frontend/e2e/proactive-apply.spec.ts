import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { registerAccount } from './register';

/**
 * A3.2 — the bell's apply/undo buttons are the product's whole promise: a
 * suggestion the user did not ask for, turned into one click that fixes one
 * overdue task — and one click that takes it back.
 *
 * The sweep journey drives the REAL sweep, the REAL approve endpoint (AX-2
 * atomic claim) and the REAL undo endpoint (AX-3 single-use claim), then
 * checks the task through the API — the buttons must change the user's data,
 * not just the panel's own state.
 *
 * The journey needs the CI-only sweep override (PROACTIVE_INTERVAL_MS=2000 in
 * the web-e2e job env, the same pattern as THROTTLE_SCALE): production runs
 * the sweep every five minutes and a poll that long has no place in a test
 * suite. Where the override is absent the journey skips with this reason —
 * visible in the report, not silently green.
 */

const API = `${process.env.BASE_URL ?? 'http://127.0.0.1:3000'}/api/v1`;
const PASSWORD = 'E2eApply12345!';

/** The web-e2e job sets PROACTIVE_INTERVAL_MS at the job level, so both the
 *  API process and this test see it — the coupling is one line, by design. */
const SWEEP_OVERRIDE = process.env.PROACTIVE_INTERVAL_MS === '2000';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

// Quiet hours are judged in the user's timezone (22-08 local), so the sweep
// is only audible when "now" is daytime where the user lives. CI runs at
// arbitrary hours; one of these zones always has daytime right now.
const DAYTIME_ZONES = [
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Tehran',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Auckland',
];

function daytimeZone(): string {
  const zone = DAYTIME_ZONES.find((candidate) => {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: candidate, hour: '2-digit', hour12: false }).format(new Date()),
    );
    return hour >= 9 && hour < 21;
  });
  return zone ?? 'UTC';
}

async function session(request: APIRequestContext): Promise<Session> {
  return registerAccount(request, {
    api: API,
    prefix: 'e2e-apply',
    password: PASSWORD,
    timezone: daytimeZone(),
    displayName: 'Proactive Apply E2E',
  });
}

async function signIn(page: Page, current: Session) {
  await page.addInitScript((value) => {
    localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
  }, current);
}

test.describe('A3.2 — the bell applies a suggestion', () => {
  test.describe.configure({ timeout: 120_000 });
  let current: Session;

  test.beforeAll(async ({ request }) => {
    current = await session(request);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page, current);
  });

  test('an overdue task becomes a suggestion; apply moves its due date; undo restores it', async ({ page, request }) => {
    test.skip(!SWEEP_OVERRIDE, 'needs the CI-only sweep override (PROACTIVE_INTERVAL_MS=2000 in the web-e2e job); production sweeps every five minutes');

    // The sweep's own consent switch, set the way a user would.
    const on = await request.patch(`${API}/ai/settings`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { proactive: true },
    });
    expect(on.ok(), await on.text()).toBeTruthy();

    const due = new Date(Date.now() - 3600_000).toISOString();
    const created = await request.post(`${API}/tasks`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { title: 'کار عقب‌افتادهٔ قابل اعمال', due_date: due },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const createdBody: unknown = await created.json();
    const task = ((createdBody as { data?: { id: string; due_date: string } }).data ?? createdBody) as {
      id: string;
      due_date: string;
    };

    await page.goto('/');
    await page.getByTestId('notification-bell').click();

    // The sweep runs on the two-second override; reloading is how the panel
    // sees new rows (the mounted query otherwise refreshes each minute).
    let sawApply = false;
    for (let attempt = 0; attempt < 12 && !sawApply; attempt += 1) {
      await page.reload();
      await page.getByTestId('notification-bell').click();
      sawApply = await page.getByTestId('notification-apply').isVisible().catch(() => false);
      if (!sawApply) await page.waitForTimeout(2_500);
    }
    expect(sawApply, 'the sweep should produce a suggestion within ~30s').toBe(true);

    // A3.3 — the bell shows the plan's steps before the click, so the user
    // approves what the plan will do, not only a title.
    await expect(page.getByTestId('notification-plan')).toBeVisible();
    await expect(page.getByTestId('notification-plan-step').first()).toBeVisible();

    await page.getByTestId('notification-apply').click();
    // The undo button appears as soon as the refetched row reports COMPLETED —
    // then the API, not the panel, is the contract.
    await expect(page.getByTestId('notification-undo')).toBeVisible();

    const afterApply = await request.get(`${API}/tasks/${task.id}`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    expect(afterApply.ok(), await afterApply.text()).toBeTruthy();
    const appliedBody: unknown = await afterApply.json();
    const applied = ((appliedBody as { data?: { due_date: string } }).data ?? appliedBody) as { due_date: string };
    expect(applied.due_date).not.toBe(task.due_date);
    expect(new Date(applied.due_date).getTime()).toBeGreaterThan(Date.now());

    // The undo token survives a reload (localStorage, keyed by plan id).
    await page.reload();
    await page.getByTestId('notification-bell').click();
    await expect(page.getByTestId('notification-undo')).toBeVisible();
    await page.getByTestId('notification-undo').click();

    // The click starts the undo request; poll the API until it lands instead of
    // reading once and racing the request (the panel's own refetch is the signal
    // the user sees, not something this test can await directly).
    await expect
      .poll(
        async () => {
          const res = await request.get(`${API}/tasks/${task.id}`, {
            headers: { authorization: `Bearer ${current.token}` },
          });
          const body: unknown = await res.json();
          const parsed = ((body as { data?: { due_date: string } }).data ?? body) as { due_date: string };
          return parsed.due_date;
        },
        { timeout: 15_000 },
      )
      .toBe(task.due_date);

    // Decided means decided: the suggestion never re-offers.
    await expect(page.getByTestId('notification-apply')).toHaveCount(0);
  });

  test('a plain notification never offers apply', async ({ page, request }) => {
    const created = await request.post(`${API}/notifications`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: {
        notification_type: 'TIME_BASED',
        title: 'یادآور ساده',
        body: 'این ردیف هیچ planی ندارد.',
        scheduled_at: new Date(Date.now() - 1000).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();

    // The bell only shows SENT rows; the update endpoint lets the test say
    // exactly that instead of waiting for the 30-second dispatcher.
    const list = await request.get(`${API}/notifications?status=PENDING`, {
      headers: { authorization: `Bearer ${current.token}` },
    });
    const listBody: unknown = await list.json();
    const rows = ((listBody as { data?: Array<{ id: string; notification_type: string }> }).data ?? listBody) as Array<{
      id: string;
      notification_type: string;
    }>;
    const row = rows.find((n) => n.notification_type === 'TIME_BASED');
    expect(row).toBeTruthy();
    const sent = await request.patch(`${API}/notifications/${row!.id}`, {
      headers: { authorization: `Bearer ${current.token}` },
      data: { status: 'SENT' },
    });
    expect(sent.ok(), await sent.text()).toBeTruthy();

    await page.goto('/');
    await page.getByTestId('notification-bell').click();
    await expect(page.getByTestId('notification-item').first()).toBeVisible();
    // No agent_plan_id on user-created rows: the bell must not invent one.
    await expect(page.getByTestId('notification-apply')).toHaveCount(0);
    await expect(page.getByTestId('notification-undo')).toHaveCount(0);
  });
});
