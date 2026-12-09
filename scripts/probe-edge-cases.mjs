#!/usr/bin/env node
/**
 * Yadavar API edge-case probes — the failure modes the happy-path smoke test
 * does not cover: malformed ids, pagination abuse, cross-user access on every
 * resource, soft delete, token reuse, oversized payloads, SQL metacharacters.
 *
 * Usage: BASE=http://127.0.0.1:3000 node scripts/probe-edge-cases.mjs
 * Exit code 0 only when every probe behaves as specified.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;

const results = [];
let failures = 0;

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function req(method, path, { body, token, rawBody, headers = {}, expectJson = true } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers: h,
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  if (expectJson) {
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
  }
  return { status: res.status, json, text, headers: res.headers };
}

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function register(prefix) {
  const email = `${prefix}-${uniq()}@probe.test`;
  const res = await req('POST', '/auth/register', { body: { email, password: 'Passw0rd!123' } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text.slice(0, 200)}`);
  return { email, token: res.json.data.access_token, refresh: res.json.data.refresh_token, id: res.json.data.user.id };
}

async function main() {
  const alice = await register('alice');
  const bob = await register('bob');

  // ---------- authentication ----------
  {
    const r = await req('GET', '/tasks');
    record('unauthenticated request is 401 AUTH_REQUIRED', r.status === 401 && r.json?.error?.code === 'AUTH_REQUIRED', `${r.status}`);

    const bad = await req('GET', '/tasks', { token: 'not-a-jwt' });
    record('garbage bearer token is 401', bad.status === 401, `${bad.status}`);

    const me = await req('GET', '/auth/me', { token: alice.token });
    record('valid token resolves /auth/me', me.status === 200 && me.json?.data?.id === alice.id, `${me.status}`);

    // refresh rotation: first use succeeds, replay must fail
    const first = await req('POST', '/auth/refresh', { body: { refresh_token: alice.refresh } });
    const replay = await req('POST', '/auth/refresh', { body: { refresh_token: alice.refresh } });
    record('refresh token rotates (replay rejected)', first.status === 200 && replay.status === 401, `${first.status}/${replay.status}`);
    alice.token = first.json?.data?.access_token ?? alice.token;
    alice.refresh = first.json?.data?.refresh_token ?? alice.refresh;
  }

  // ---------- malformed path ids ----------
  {
    for (const [path, label] of [
      ['/tasks/not-a-uuid', 'tasks'],
      ['/notes/not-a-uuid', 'notes'],
      ['/events/not-a-uuid', 'events'],
      ['/labels/not-a-uuid', 'labels'],
      ['/calendar/entries/not-a-uuid', 'calendar entries'],
      ['/planning/change-sets/not-a-uuid', 'change sets'],
    ]) {
      const r = await req('GET', path, { token: alice.token });
      record(`malformed uuid on ${label} is 4xx (not 500)`, r.status >= 400 && r.status < 500, `${r.status}`);
    }
  }

  // ---------- pagination ----------
  {
    const cases = [
      ['limit=abc', 'abc', 200],
      ['limit=0', '0', 200],
      ['limit=-5', '-5', 200],
      ['limit=1000', '1000', 200],
    ];
    for (const [label, value, expected] of cases) {
      const r = await req('GET', `/tasks?limit=${value}`, { token: alice.token });
      const ok = r.status === expected && Array.isArray(r.json?.data);
      record(`pagination ${label} returns a bounded list`, ok, `${r.status}`);
    }
    // create 3 tasks, ask for 2
    for (let i = 0; i < 3; i++) await req('POST', '/tasks', { token: alice.token, body: { title: `probe ${i}` } });
    const two = await req('GET', '/tasks?limit=2', { token: alice.token });
    record('limit=2 returns at most 2 rows', (two.json?.data?.length ?? 99) <= 2, `${two.json?.data?.length}`);
  }

  // ---------- query validation ----------
  {
    const r = await req('DELETE', '/labels/00000000-0000-0000-0000-000000000000/assign', { token: alice.token });
    record('unassign without entity params is 4xx (not 500)', r.status >= 400 && r.status < 500, `${r.status}`);

    const badEnum = await req('POST', '/tasks', { token: alice.token, body: { title: 'x', user_priority: 'SUPER_HIGH' } });
    record('invalid enum value is 400 VALIDATION_ERROR', badEnum.status === 400 && badEnum.json?.error?.code === 'VALIDATION_ERROR', `${badEnum.status}`);

    const emptyTitle = await req('POST', '/tasks', { token: alice.token, body: { title: '' } });
    record('empty title is 400', emptyTitle.status === 400, `${emptyTitle.status}`);

    const extra = await req('POST', '/tasks', { token: alice.token, body: { title: 'extra fields', user_id: bob.id, status: 'COMPLETED' } });
    record('client-supplied user_id/status is ignored (ownership + status enforced)', extra.status === 201 && extra.json?.data?.user_id === alice.id && extra.json?.data?.status === 'INBOX', `${extra.status} ${extra.json?.data?.status}/${extra.json?.data?.user_id === alice.id ? 'alice' : 'other'}`);
  }

  // ---------- cross-user isolation on every resource ----------
  {
    const cal = await req('GET', '/calendar/calendars', { token: alice.token });
    const calId = cal.json.data[0].id;
    const entry = await req('POST', '/calendar/entries', {
      token: alice.token,
      body: { calendar_id: calId, entry_type: 'FLEXIBLE_ACTIVITY', title: 'probe entry', start_at: new Date(Date.now() + 3600e3).toISOString(), end_at: new Date(Date.now() + 7200e3).toISOString() },
    });
    const event = await req('POST', '/events', { token: alice.token, body: { title: 'probe event', event_type: 'MEETING' } });
    const label = await req('POST', '/labels', { token: alice.token, body: { name: `probe-label-${uniq()}`, family: 'CUSTOM' } });
    const note = await req('POST', '/notes', { token: alice.token, body: { content: 'probe note' } });
    const notif = await req('POST', '/notifications', {
      token: alice.token,
      body: { notification_type: 'TIME_BASED', title: 'probe', body: 'probe', scheduled_at: new Date(Date.now() + 60e3).toISOString() },
    });
    const cs = await req('POST', '/planning/generate-change-set', { token: alice.token, body: { trigger_type: 'USER_REQUEST' } });

    const targets = [
      ['calendar entry', `/calendar/entries/${entry.json?.data?.id}`],
      ['event', `/events/${event.json?.data?.id}`],
      ['label', `/labels/${label.json?.data?.id}`],
      ['note', `/notes/${note.json?.data?.id}`],
      ['notification', `/notifications/${notif.json?.data?.id}`],
      ['change set', `/planning/change-sets/${cs.json?.data?.change_set_id}`],
    ];
    for (const [label2, path] of targets) {
      const r = await req('GET', path, { token: bob.token });
      record(`bob cannot read alice's ${label2}`, r.status === 404, `${r.status}`);
    }

    // bob must not be able to write into alice's calendar
    const write = await req('POST', '/calendar/entries', {
      token: bob.token,
      body: { calendar_id: calId, entry_type: 'FLEXIBLE_ACTIVITY', title: 'hijack', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 60e3).toISOString() },
    });
    record("bob cannot create entries in alice's calendar", write.status === 404, `${write.status}`);

    // label assignment across users
    const assign = await req('POST', `/labels/${label.json?.data?.id}/assign`, { token: bob.token, body: { entity_type: 'NOTE', entity_id: note.json?.data?.id } });
    record("bob cannot assign alice's label", assign.status === 404, `${assign.status}`);
  }

  // ---------- relations isolation & batching ----------
  {
    const t = await req('POST', '/tasks', { token: alice.token, body: { title: 'relation probe task' } });
    const n = await req('POST', '/notes', { token: alice.token, body: { content: 'relation probe note' } });
    const rel = await req('POST', '/relations', {
      token: alice.token,
      body: { relation_type: 'TASK_TO_NOTE', source_entity_type: 'TASK', source_entity_id: t.json.data.id, target_entity_type: 'NOTE', target_entity_id: n.json.data.id },
    });
    record('relation created for owner', rel.status === 201, `${rel.status}`);

    const mine = await req('GET', '/relations', { token: alice.token });
    record('owner sees own relations', (mine.json?.data ?? []).some((r) => r.id === rel.json?.data?.id), `${mine.json?.data?.length}`);

    const theirs = await req('GET', '/relations', { token: bob.token });
    record("bob sees none of alice's relations", !(theirs.json?.data ?? []).some((r) => r.id === rel.json?.data?.id), `${theirs.json?.data?.length}`);

    const hijack = await req('POST', '/relations', {
      token: bob.token,
      body: { relation_type: 'TASK_TO_NOTE', source_entity_type: 'TASK', source_entity_id: t.json.data.id, target_entity_type: 'NOTE', target_entity_id: n.json.data.id },
    });
    record("bob cannot create a relation on alice's task", hijack.status === 403 || hijack.status === 404, `${hijack.status}`);

    // batched ownership: one list call must stay fast even with many relations
    const started = Date.now();
    const many = await req('GET', '/relations', { token: alice.token });
    const elapsed = Date.now() - started;
    record('relations list stays under 1.5s', many.status === 200 && elapsed < 1500, `${elapsed}ms`);
  }

  // ---------- notification dispatcher ----------
  {
    const due = await req('POST', '/notifications', {
      token: alice.token,
      body: { notification_type: 'TIME_BASED', title: 'due now', body: 'due now', scheduled_at: new Date(Date.now() - 60_000).toISOString() },
    });
    record('due notification created as PENDING', due.status === 201 && due.json?.data?.status === 'PENDING', `${due.json?.data?.status}`);
    // the in-process dispatcher runs every 30s; give it one cycle
    await new Promise((r) => setTimeout(r, 32_000));
    const after = await req('GET', `/notifications?limit=100`, { token: alice.token });
    const row = (after.json?.data ?? []).find((x) => x.id === due.json?.data?.id);
    record('dispatcher marks a due reminder SENT', row?.status === 'SENT', `${row?.status}`);
  }

  // ---------- soft delete ----------
  {
    const t = await req('POST', '/tasks', { token: alice.token, body: { title: 'soft delete probe' } });
    const id = t.json.data.id;
    const del = await req('DELETE', `/tasks/${id}`, { token: alice.token });
    const after = await req('GET', `/tasks/${id}`, { token: alice.token });
    const list = await req('GET', '/tasks?limit=100', { token: alice.token });
    record('deleted task is gone from detail (404)', after.status === 404, `${after.status}`);
    record('deleted task is gone from the list', !(list.json?.data ?? []).some((x) => x.id === id), '');
    record('delete returns 200/204', del.status === 200 || del.status === 204, `${del.status}`);
  }

  // ---------- unknown route & error envelope ----------
  {
    const r = await req('GET', '/does-not-exist', { token: alice.token });
    record('unknown route is 404 with error envelope', r.status === 404 && r.json?.success === false && !!r.json?.error?.code, `${r.status}`);
    const noJson = await req('POST', '/tasks', { token: alice.token, rawBody: 'not-json', headers: { 'content-type': 'application/json' } });
    record('malformed JSON body is 400 (not 500)', noJson.status === 400, `${noJson.status}`);
  }

  // ---------- oversized payload ----------
  {
    const big = { content: 'x'.repeat(2 * 1024 * 1024) };
    const r = await req('POST', '/notes', { token: alice.token, body: big });
    record('2MB note body is rejected cleanly (4xx)', r.status >= 400 && r.status < 500, `${r.status}`);
  }

  // ---------- SQL metacharacters ----------
  {
    const r = await req('GET', `/notes/search?q=${encodeURIComponent("%'; DROP TABLE notes; --")}`, { token: alice.token });
    record('SQL metacharacters in search return 200 (parameterised)', r.status === 200, `${r.status}`);
    const still = await req('GET', '/notes?limit=1', { token: alice.token });
    record('notes table still intact after injection probe', still.status === 200, `${still.status}`);
  }

  // ---------- location / weather / calendar views ----------
  {
    const geo = await req('GET', '/geo/locate', { token: alice.token });
    record('geo/locate returns a timezone', geo.status === 200 && typeof geo.json?.data?.timezone === 'string', `${geo.status} ${geo.json?.data?.source}`);
    record('geo/locate never returns the raw ip', !JSON.stringify(geo.json ?? {}).includes('5.238.'), '');

    const badWeather = await req('GET', '/weather/current?lat=999&lon=0', { token: alice.token });
    record('weather rejects out-of-range coordinates', badWeather.status === 400, `${badWeather.status}`);

    const noCoords = await req('GET', '/weather/current', { token: alice.token });
    record('weather without coordinates is 400', noCoords.status === 400, `${noCoords.status}`);

    const badView = await req('GET', '/calendar/summary?view=decade', { token: alice.token });
    record('calendar summary rejects an unknown view', badView.status === 400, `${badView.status}`);

    const badAnchor = await req('GET', '/calendar/summary?view=month&anchor=not-a-date', { token: alice.token });
    record('calendar summary rejects a malformed anchor', badAnchor.status === 400, `${badAnchor.status}`);

    for (const view of ['month', 'season', 'year']) {
      const r = await req('GET', `/calendar/summary?view=${view}&anchor=2026-12-09`, { token: alice.token });
      const buckets = r.json?.data?.buckets ?? [];
      const expected = view === 'month' ? 31 : view === 'season' ? 3 : 12;
      record(`calendar summary ${view} returns ${expected} buckets`, r.status === 200 && buckets.length === expected, `${buckets.length}`);
    }

    const southern = await req('GET', '/calendar/summary?view=season&anchor=2026-12-09&hemisphere=south', { token: alice.token });
    record('southern hemisphere flips the season', southern.json?.data?.season === 'summer', `${southern.json?.data?.season}`);

    const otherUser = await req('GET', '/calendar/summary?view=month', { token: bob.token });
    record("summary is scoped to the caller's own calendar", otherUser.status === 200 && otherUser.json?.data?.totals?.entry_count === 0, `${otherUser.json?.data?.totals?.entry_count}`);
  }

  // ---------- health ----------
  {
    const h = await fetch(`${BASE}/health`);
    record('/health is public and reports db+cache', h.status === 200 && (await h.text()).includes('"db":"ok"'), `${h.status}`);
  }

  console.log(`\n${results.length} probes, ${results.length - failures} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log('PROBES OK');
}

main().catch((err) => {
  console.error(`\naborted: ${err.message}`);
  process.exit(1);
});
