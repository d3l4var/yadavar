import { expect, test, type APIRequestContext } from '@playwright/test';
import { registerAccount } from './register';

const API = `${process.env.BASE_URL ?? 'http://10.39.99.209'}/api/v1';
const PASSWORD = 'E2eLegacyGoals12345!';

test.describe('legacy all-day goal compatibility', () => {
  test('historical all-day entries remain visible as goals across month boundaries', async ({ request }: { request: APIRequestContext }) => {
    const session = await registerAccount(request, {
      api: API,
      prefix: 'e2e-legacy-goal',
      password: PASSWORD,
      timezone: 'UTC',
      displayName: 'Legacy Goal Compatibility',
    });
    const headers = { authorization: `Bearer ${session.token}` };

    const calendarResponse = await request.post(`${API}/calendar/calendars`, {
      headers,
      data: { name: 'Historical goals', timezone: 'UTC' },
    });
    expect(calendarResponse.ok(), await calendarResponse.text()).toBeTruthy();
    const calendarId = (await calendarResponse.json()).data.id as string;

    // Model an older, already-stored all_day row with the pre-existing API
    // contract. The goals endpoint must read it; no migration or new flag is
    // required to distinguish it from a goal in aggregate calendar views.
    const entryResponse = await request.post(`${API}/calendar/entries`, {
      headers,
      data: {
        calendar_id: calendarId,
        entry_type: 'FIXED_COMMITMENT',
        title: 'Historical multi-day commitment',
        start_at: '2024-02-28T00:00:00.000Z',
        end_at: '2024-03-03T00:00:00.000Z',
        all_day: true,
      },
    });
    expect(entryResponse.ok(), await entryResponse.text()).toBeTruthy();
    const entryId = (await entryResponse.json()).data.id as string;

    for (const anchor of ['2024-02-01', '2024-03-01']) {
      const response = await request.get(
        `${API}/calendar/goals?view=month&anchor=${anchor}&calendar_id=${calendarId}`,
        { headers },
      );
      expect(response.ok(), await response.text()).toBeTruthy();
      const payload = (await response.json()).data as {
        goals: Array<{ id: string; title: string; start_at: string; end_at: string }>;
      };
      const goal = payload.goals.find((item) => item.id === entryId);
      expect(goal).toMatchObject({
        id: entryId,
        title: 'Historical multi-day commitment',
        start_at: '2024-02-28T00:00:00.000Z',
        end_at: '2024-03-03T00:00:00.000Z',
      });
    }
  });
});
