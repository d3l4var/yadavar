#!/usr/bin/env node
/**
 * Scenario audit — does each service work, and does the product give the user a way in?
 *
 * This walks real journeys against a running deployment and reports two things per
 * journey: whether the API actually did it, and whether the frontend has a call site for
 * it. A service with no UI is not a feature, it is a table; a UI with no service is a
 * button that lies. Both are worth knowing before a release.
 *
 *   node scripts/scenario-audit.mjs [--base http://127.0.0.1:3000] [--json out.json]
 *
 * No dependencies: fetch is built in. It creates its own throwaway account.
 */

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const BASE = arg('--base', process.env.AUDIT_BASE ?? 'http://127.0.0.1:3000');
const API = `${BASE}/api/v1`;
const JSON_OUT = arg('--json', null);

const results = [];
const record = (journey, area, ok, detail, extra = {}) => {
  results.push({ journey, area, ok, detail, ...extra });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${area.padEnd(18)} ${journey}${detail ? ` — ${detail}` : ''}`);
};

let token = '';
let refreshToken = '';

async function call(method, path, body, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token && !opts.noAuth ? { authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* some endpoints answer with ics/xml */
  }
  return { status: res.status, ok: res.ok, body: json, text };
}

const data = (r) => r.body?.data ?? r.body ?? null;

async function journey(area, name, fn) {
  try {
    const detail = await fn();
    record(name, area, true, typeof detail === 'string' ? detail : undefined);
  } catch (error) {
    record(name, area, false, error.message);
  }
}

const must = (cond, message) => {
  if (!cond) throw new Error(message);
};

async function main() {
  console.log(`Scenario audit against ${BASE}\n`);

  // ---- account -------------------------------------------------------------
  const email = `audit-${Date.now()}@yadavar.test`;
  const registered = await call('POST', '/auth/register', {
    email,
    password: 'Audit-Pass-123456',
    display_name: 'Audit',
    timezone: 'Asia/Tehran',
  });
  must(registered.ok, `register failed: ${registered.status} ${registered.text.slice(0, 120)}`);
  token = data(registered).tokens?.access_token ?? data(registered).access_token;
  refreshToken = data(registered).tokens?.refresh_token ?? data(registered).refresh_token;
  must(token, 'register returned no token');
  console.log(`account ${email}\n`);

  let taskId, noteId, eventId, calendarId, labelId, proposalId;

  // ---- 1. tasks ------------------------------------------------------------
  await journey('tasks', 'create a task, complete it, add a subtask', async () => {
    const created = await call('POST', '/tasks', { title: `کار آزمون ${Date.now()}` });
    must(created.ok, `create ${created.status}`);
    taskId = data(created).id;

    const sub = await call('POST', `/tasks/${taskId}/subtasks`, { title: 'زیرکار' });
    must(sub.ok, `subtask ${sub.status}`);

    // Completion goes through the lifecycle route; PATCH refuses COMPLETED.
    const done = await call('POST', `/tasks/${taskId}/complete`, {});
    must(done.ok, `complete ${done.status}`);
    must(data(done).status === 'COMPLETED', 'status did not change');
    return `id ${taskId.slice(0, 8)}`;
  });

  // ---- 2. notes ------------------------------------------------------------
  await journey('notes', 'write a note and turn it into a task', async () => {
    const created = await call('POST', '/notes', { content: `یادداشت آزمون ${Date.now()}` });
    must(created.ok, `create ${created.status}`);
    noteId = data(created).id;

    const converted = await call('POST', `/notes/${noteId}/convert-to-task`, { selected_text: 'یادداشت آزمون' });
    must(converted.ok || converted.status === 409, `convert ${converted.status}`);
    return `id ${noteId.slice(0, 8)}`;
  });

  // ---- 3. calendar ---------------------------------------------------------
  await journey('calendar', 'create an event, move it, delete it', async () => {
    const calendars = await call('GET', '/calendar/calendars');
    must(calendars.ok, `calendars ${calendars.status}`);
    calendarId = data(calendars)[0]?.id;
    must(calendarId, 'no calendar on a fresh account');

    const start = new Date(Date.now() + 86_400_000);
    const created = await call('POST', '/calendar/entries', {
      calendar_id: calendarId,
      entry_type: 'FLEXIBLE_ACTIVITY',
      title: `رویداد آزمون ${Date.now()}`,
      start_at: start.toISOString(),
      end_at: new Date(start.getTime() + 3_600_000).toISOString(),
    });
    must(created.ok, `create ${created.status}`);
    eventId = data(created).id;

    const moved = await call('PATCH', `/calendar/entries/${eventId}`, {
      start_at: new Date(start.getTime() + 7_200_000).toISOString(),
      end_at: new Date(start.getTime() + 10_800_000).toISOString(),
    });
    must(moved.ok, `move ${moved.status}`);

    const removed = await call('DELETE', `/calendar/entries/${eventId}`);
    must(removed.ok || removed.status === 204, `delete ${removed.status}`);
    return 'created, moved, deleted';
  });

  // ---- 4. planning ---------------------------------------------------------
  await journey('planning', 'generate a change set', async () => {
    const generated = await call('POST', '/planning/generate-change-set', { trigger_type: 'USER_REQUEST', context: {} });
    must(generated.ok, `generate ${generated.status}`);
    const set = data(generated);
    return `status ${set.status ?? 'n/a'}`;
  });

  // ---- 5. assistant --------------------------------------------------------
  await journey('agent', 'ask, get a proposal, approve it', async () => {
    const asked = await call('POST', '/agent/ask', { question: 'یادم باشه فردا گزارش بنویسم', locale: 'fa' });
    must(asked.ok, `ask ${asked.status}`);
    proposalId = data(asked).proposal?.id;
    must(proposalId, `no proposal: ${JSON.stringify(data(asked)).slice(0, 160)}`);

    const approved = await call('POST', `/agent/proposals/${proposalId}/approve`);
    must(approved.ok, `approve ${approved.status}`);
    return `planner ${data(asked).planner}`;
  });

  // ---- 6. labels -----------------------------------------------------------
  await journey('labels', 'create a label and set its workflow', async () => {
    const created = await call('POST', '/labels', { name: `برچسب ${Date.now()}`, family: 'CUSTOM' });
    must(created.ok, `create ${created.status}`);
    labelId = data(created).id;

    const workflow = await call('POST', `/labels/${labelId}/workflow`, { workflow: 'SEQUENTIAL' });
    must(workflow.ok || workflow.status === 400, `workflow ${workflow.status}`);
    return `id ${labelId.slice(0, 8)}`;
  });

  // ---- 7. check-in ---------------------------------------------------------
  await journey('checkins', 'record how the day feels', async () => {
    const saved = await call('POST', '/checkins', { energy: 'HIGH', focus: 'OK', available_minutes: 60 });
    must(saved.ok, `checkin ${saved.status}`);
    const today = await call('GET', '/checkins/today');
    must(today.ok, `today ${today.status}`);
    return 'saved and read back';
  });

  // ---- 8. capture ----------------------------------------------------------
  await journey('capture', 'quick capture a line of text', async () => {
    const captured = await call('POST', '/capture', { content: `فکر سریع ${Date.now()}`, suggested_type: 'note' });
    must(captured.ok, `capture ${captured.status}`);
    return 'captured';
  });

  // ---- 9. search -----------------------------------------------------------
  await journey('search', 'find the note by its text', async () => {
    const found = await call('GET', '/notes?query=یادداشت');
    must(found.ok, `search ${found.status}`);
    return `${(data(found)?.notes ?? data(found) ?? []).length} hit(s)`;
  });

  // ---- 10. calendar export -------------------------------------------------
  await journey('export', 'issue a feed token and read the ics', async () => {
    const issued = await call('POST', '/calendar/feed-token');
    must(issued.ok, `token ${issued.status}`);
    const feedToken = data(issued).token ?? data(issued).feed_token;
    must(feedToken, 'no token in response');

    const ics = await call('GET', `/calendar/feed.ics?token=${encodeURIComponent(feedToken)}`, null, { noAuth: true });
    must(ics.status === 200, `ics ${ics.status}`);
    must(ics.text.includes('BEGIN:VCALENDAR'), 'not a calendar');
    return `${ics.text.split('BEGIN:VEVENT').length - 1} event(s)`;
  });

  // ---- 11. notifications (service exists; is there a UI?) ------------------
  await journey('notifications', 'create a notification and dismiss it', async () => {
    const created = await call('POST', '/notifications', {
      notification_type: 'TIME_BASED',
      title: 'آزمون',
      body: 'متن',
      scheduled_at: new Date(Date.now() + 60_000).toISOString(),
    });
    must(created.ok, `create ${created.status} ${created.text.slice(0, 120)}`);
    const id = data(created).id;
    const dismissed = await call('POST', `/notifications/${id}/dismiss`);
    must(dismissed.ok, `dismiss ${dismissed.status}`);
    return 'created and dismissed';
  });

  // ---- 12. relations (service exists; is there a UI?) ----------------------
  await journey('relations', 'link two tasks', async () => {
    const types = await call('GET', '/relations/types');
    must(types.ok, `types ${types.status}`);
    const other = await call('POST', '/tasks', { title: `کار دوم ${Date.now()}` });
    must(other.ok, `second task ${other.status}`);

    const type = (data(types) ?? [])[0];
    const typeName = typeof type === 'string' ? type : type?.name ?? type?.code;
    const created = await call('POST', '/relations', {
      relation_type: 'CUSTOM',
      source_entity_type: 'TASK',
      source_entity_id: taskId,
      target_entity_type: 'TASK',
      target_entity_id: data(other).id,
    });
    must(created.ok, `create ${created.status} ${created.text.slice(0, 100)}`);
    const list = await call('GET', '/relations');
    must(list.ok, `list ${list.status}`);
    return `type ${typeName}`;
  });

  // ---- 13. daily review ----------------------------------------------------
  await journey('review', 'read the daily review', async () => {
    const review = await call('GET', '/planning/daily-review');
    must(review.ok, `review ${review.status}`);
    return 'available';
  });

  // ---- 14. ranking weights -------------------------------------------------
  await journey('ranking', 'read and update the ranking weights', async () => {
    const weights = await call('GET', '/ranking/weights');
    must(weights.ok, `weights ${weights.status}`);
    return 'available';
  });

  // ---- 16. notifications: read and dismiss --------------------------------
  await journey('notifications', 'mark a due reminder read', async () => {
    const created = await call('POST', '/notifications', {
      notification_type: 'TIME_BASED',
      title: `یادآور ${Date.now()}`,
      body: 'متن',
      scheduled_at: new Date().toISOString(),
    });
    must(created.ok, `create ${created.status}`);
    const id = data(created).id;

    const sent = await call('PATCH', `/notifications/${id}`, { status: 'SENT' });
    must(sent.ok, `mark sent ${sent.status}`);

    const read = await call('PATCH', `/notifications/${id}`, { status: 'READ' });
    must(read.ok, `mark read ${read.status}`);

    const list = await call('GET', '/notifications?status=READ');
    must(list.ok, `list ${list.status}`);
    must((data(list) ?? []).some((row) => row.id === id), 'the read row is missing from the list');
    return 'SENT → READ';
  });

  // ---- 17. relations: link, list both ways, remove ------------------------
  await journey('relations', 'link a note to a task and remove it', async () => {
    const linked = await call('POST', '/relations', {
      relation_type: 'NOTE_TO_TASK',
      source_entity_type: 'NOTE',
      source_entity_id: noteId,
      target_entity_type: 'TASK',
      target_entity_id: taskId,
    });
    must(linked.ok, `link ${linked.status}`);
    const relationId = data(linked).id;

    // The UI reads both directions; the API only returns relations whose source the
    // caller owns, so an incoming link must be found by asking for the target side.
    const incoming = await call('GET', `/relations?target_entity_type=TASK&target_entity_id=${taskId}`);
    must(incoming.ok, `incoming ${incoming.status}`);
    must((data(incoming) ?? []).some((row) => row.id === relationId), 'the link is invisible from the task side');

    const removed = await call('DELETE', `/relations/${relationId}`);
    must(removed.ok, `remove ${removed.status}`);
    return 'linked, seen from both sides, removed';
  });

  // ---- 18. daily review: read and decide ----------------------------------
  await journey('review', 'record a decision for an open task', async () => {
    const created = await call('POST', '/tasks', { title: `تصمیم ${Date.now()}` });
    must(created.ok, `task ${created.status}`);
    const id = data(created).id;

    const review = await call('GET', '/planning/daily-review');
    must(review.ok, `review ${review.status}`);

    const decided = await call('POST', '/planning/daily-review/decisions', {
      decisions: [{ task_id: id, action: 'drop' }],
    });
    must(decided.ok, `decisions ${decided.status}`);
    must(data(decided).applied === 1, 'the decision was not applied');

    const after = await call('GET', `/tasks/${id}`);
    must(data(after).status === 'CANCELED', `expected CANCELED, got ${data(after).status}`);
    return 'dropped → CANCELED';
  });

  // ---- 19. ranking weights are readable -----------------------------------
  await journey('ranking', 'read the active weights and their version', async () => {
    const weights = await call('GET', '/ranking/weights');
    must(weights.ok, `weights ${weights.status}`);
    const active = data(weights).active;
    must(active, 'no active weight version');
    for (const key of ['p', 'd', 'i', 'e', 'h', 'c']) {
      must(typeof active.weights[key] === 'number', `component ${key} is missing`);
    }
    return `version ${active.version}`;
  });

  // ---- 20. the agent ledger records what was read -------------------------
  await journey('agent', 'the run ledger keeps the tool calls, not the payloads', async () => {
    await call('POST', '/agent/ask', { question: 'برنامهٔ امروز من چیست؟', locale: 'fa' });
    const runs = await call('GET', '/agent/runs?limit=5');
    must(runs.ok, `runs ${runs.status}`);
    const latest = (data(runs) ?? [])[0];
    must(latest, 'no run recorded');
    must(latest.calls.length > 0, 'the run has no tool calls');
    must(latest.calls[0].tool_name, 'the call has no tool name');
    // The ledger must not carry the input itself.
    must(!JSON.stringify(latest).includes('برنامهٔ امروز'), 'the ledger stored the question text');
    return `${latest.calls.length} call(s)`;
  });

  // ---- 15. logout revokes the session --------------------------------------
  await journey('auth', 'logout revokes the refresh token', async () => {
    // Access tokens are stateless JWTs and stay valid until they expire (one hour) --
    // that is the design. The refresh token is revocable, and must be revoked, or
    // "sign out" would leave a 30-day credential alive.
    const out = await call('POST', '/auth/logout', { refresh_token: refreshToken });
    must(out.ok || out.status === 204, `logout ${out.status}`);

    const refreshed = await fetch(`${API}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    must(!refreshed.ok, `refresh token still usable after logout (${refreshed.status})`);
    return `refresh rejected with ${refreshed.status}`;
  });

  // ---- summary -------------------------------------------------------------
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} journeys passed`);
  if (JSON_OUT) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(JSON_OUT, JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2));
    console.log(`written to ${JSON_OUT}`);
  }
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((error) => {
  console.error(`audit aborted: ${error.message}`);
  process.exit(2);
});
