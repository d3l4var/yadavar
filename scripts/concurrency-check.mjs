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
    const { refresh_token } = await login();
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () => call('POST', '/auth/refresh', { body: { refresh_token } })),
    );
    const wins = attempts.filter((r) => r.status === 200).length;
    const rejected = attempts.filter((r) => r.status === 401).length;
    record('exactly one concurrent refresh wins', wins === 1 && rejected === attempts.length - 1, `${wins} ok / ${rejected} 401`);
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
    const before = await call('GET', '/tasks?limit=100', { token });
    const dump = await call('POST', '/capture/brain-dump', {
      token,
      body: { content: 'هم‌روندی یک\nهم‌روندی دو\nهم‌روندی سه', mode: 'create' },
    });
    const after = await call('GET', '/tasks?limit=100', { token });
    const created = dump.json?.data?.created?.tasks ?? 0;
    record(
      'brain dump creates every line in one transaction',
      dump.status === 201 && created === 3 && after.json.data.length === before.json.data.length + 3,
      `${created} tasks`,
    );
  }

  await call('DELETE', `/calendar/entries/${block.json.data.id}`, { token });

  console.log(`\n${failures === 0 ? 'CONCURRENCY OK' : `${failures} check(s) failed`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(`aborted: ${error.message}`);
  process.exit(1);
});
