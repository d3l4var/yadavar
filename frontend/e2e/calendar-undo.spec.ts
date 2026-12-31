import { expect, test } from '@playwright/test';
import { registerAccount } from './register';

/**
 * C-010 — Undo a calendar change.
 *
 * Moving a block and then pressing «واگرد» in the block drawer restores the
 * previous time, and the undo itself is recorded so a second press refuses
 * instead of toggling the block back and forth.
 */

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1`;
const PASSWORD = 'E2eCalendarUndo123!';

interface Session {
  token: string;
  refreshToken: string;
  user: unknown;
}

const auth = (session: Session) => ({ authorization: `Bearer ${session.token}`, 'content-type': 'application/json' });

test.describe('calendar undo (C-010)', () => {
  test.describe.configure({ timeout: 90_000 });
  let session: Session;
  let calendarId: string;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(150_000);
    session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-undo',
      password: PASSWORD,
      timezone: 'Asia/Tehran',
      displayName: 'Undo E2E',
    });
    const calendars = await request.get(`${API}/calendar/calendars`, { headers: auth(session) });
    calendarId = (await calendars.json()).data[0].id as string;
  });

  test('a moved block goes back to its previous time, and the undo is not a toggle', async ({ page, request }) => {
    const start = new Date(Date.now() + 3 * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    const created = await request.post(`${API}/calendar/entries`, {
      headers: auth(session),
      data: {
        calendar_id: calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: `بلوک واگرد ${Date.now()}`,
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const entryId = (await created.json()).data.id as string;

    // Move it an hour later through the API — the change the user will undo.
    const movedStart = new Date(start.getTime() + 3_600_000);
    const moved = await request.patch(`${API}/calendar/entries/${entryId}`, {
      headers: auth(session),
      data: { start_at: movedStart.toISOString(), end_at: new Date(movedStart.getTime() + 3_600_000).toISOString() },
    });
    expect(moved.ok(), await moved.text()).toBeTruthy();

    await page.addInitScript((value) => {
      localStorage.setItem('yadavar-auth', JSON.stringify({ state: value, version: 0 }));
    }, session);

    await page.goto('/calendar');
    await page.getByTestId(`cal-entry-${entryId}`).first().click();
    await expect(page.getByTestId('entry-detail')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('entry-undo').click();
    await expect(page.getByText('به حالت قبل برگشت.')).toBeVisible({ timeout: 15_000 });

    const after = await request.get(`${API}/calendar/entries/${entryId}`, { headers: auth(session) });
    const data = (await after.json()).data as { start_at: string };
    expect(new Date(data.start_at).toISOString()).toBe(start.toISOString());

    const history = await request.get(`${API}/calendar/entries/${entryId}/history`, { headers: auth(session) });
    const rows = (await history.json()).data as Array<{ action: string }>;
    expect(rows[0].action).toBe('UNDO');
  });
});
