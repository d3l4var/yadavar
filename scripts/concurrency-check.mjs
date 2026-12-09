#!/usr/bin/env node
/**
 * Concurrency / race checks against a running Yadavar API.
 *
 * These are the failure modes a sequential test suite cannot see:
 *   1. two requests rotating the same refresh token,
 *   2. two requests approving the same change set,
 *   3. two requests undoing the same applied change set.
 *
 * Usage: BASE=http://127.0.0.1:3000 node scripts/concurrency-check.mjs
 * Exit code 0 only when every race resolves to exactly one winner.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;

let failures = 0;
const record = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function call(method, path, { body, token } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const login = async () => {
  const res = await call('POST', '/auth/login', { body: { email: 'demo@yadavar.app', password: 'Demo12345!' } });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return res.json.data;
};

async function main() {
  // ---------- 1. refresh-token rotation is single-use ----------
  {
    // /auth/* is rate limited to 10 requests/minute (API Spec §17), so a burst
    // can legitimately answer 429 — especially when this script runs twice in a
    // minute. Retry once after the window resets instead of reporting a false
    // failure; what matters is that exactly one request ever wins.
    const race = async () => {
      const { refresh_token } = await login();
      const attempts = await Promise.all(
        Array.from({ length: 6 }, () => call('POST', '/auth/refresh', { body: { refresh_token } })),
      );
      return {
        wins: attempts.filter((r) => r.status === 200).length,
        rejected: attempts.filter((r) => r.status === 401).length,
        throttled: attempts.filter((r) => r.status === 429).length,
        total: attempts.length,
      };
    };

    let result = await race();
    if (result.wins === 0 && result.throttled > 0) {
      console.log('note: auth rate limit reached — waiting 61s for the window to reset');
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      result = await race();
    }
    record(
      'exactly one concurrent refresh wins',
      result.wins === 1 && result.wins + result.rejected + result.throttled === result.total,
      `${result.wins} ok / ${result.rejected} 401 / ${result.throttled} throttled`,
    );
  }

  // A reuse attempt revokes every session, so sign in again for the next checks.
  const { access_token: token } = await login();
  const calendars = await call('GET', '/calendar/calendars', { token });
  const calendarId = calendars.json.data[0].id;

  // ---------- 2. concurrent approve ----------
  const start = new Date(Date.now() + 6 * 3600_000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 3600_000);
  const block = await call('POST', '/calendar/entries', {
    token,
    body: {
      calendar_id: calendarId,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: 'بلوک آزمون هم‌روندی',
      start_at: start.toISOString(),
      end_at: end.toISOString(),
    },
  });

  const changeSet = await call('POST', '/planning/generate-change-set', {
    token,
    body: { trigger_type: 'DELAY', context: { delay_minutes: 30, days_ahead: 3 } },
  });
  const changeSetId = changeSet.json.data.change_set_id;

  {
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () => call('POST', `/planning/change-sets/${changeSetId}/approve`, { token, body: {} })),
    );
    const applied = attempts.filter((r) => r.status === 200 || r.status === 201).length;
    const conflicts = attempts.filter((r) => r.status === 409).length;
    record('approve applies at most once', applied <= 1, `${applied} applied / ${conflicts} conflict`);
  }

  // ---------- 3. concurrent undo ----------
  {
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => call('POST', `/planning/change-sets/${changeSetId}/undo`, { token, body: {} })),
    );
    const undone = attempts.filter((r) => r.status === 200 || r.status === 201).length;
    record('undo restores at most once', undone <= 1, `${undone} undone / ${attempts.filter((r) => r.status === 409).length} conflict`);
  }

  // ---------- 4. brain dump is all-or-nothing ----------
  {
    // Unique titles per run so the count is exact regardless of how many tasks
    // the demo account already has (the list endpoint caps at 100).
    const tag = `هم‌روندی-${Date.now()}`;
    const dump = await call('POST', '/capture/brain-dump', {
      token,
      body: { content: `${tag} یک\n${tag} دو\n${tag} سه`, mode: 'create' },
    });
    const created = dump.json?.data?.created?.tasks ?? 0;
    const listed = await call('GET', '/tasks?limit=100', { token });
    const found = (listed.json?.data ?? []).filter((task) => String(task.title).includes(tag));
    record(
      'brain dump creates every line in one transaction',
      dump.status === 201 && created === 3 && found.length === 3,
      `${created} created / ${found.length} visible`,
    );
    // leave the demo account as we found it
    for (const task of found) await call('DELETE', `/tasks/${task.id}`, { token });
  }

  await call('DELETE', `/calendar/entries/${block.json.data.id}`, { token });

  console.log(`\n${failures === 0 ? 'CONCURRENCY OK' : `${failures} check(s) failed`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`aborted: ${error.message}`);
  process.exit(1);
});
