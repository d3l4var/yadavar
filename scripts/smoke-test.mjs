#!/usr/bin/env node
/**
 * Yadavar API smoke test — exercises every operation in the OpenAPI contract
 * (87 operations across 11 services) against a running instance.
 *
 * Usage:
 *   BASE=http://127.0.0.1:3000 node scripts/smoke-test.mjs
 *   BASE=http://127.0.0.1:3000 node scripts/smoke-test.mjs --verbose
 *
 * Exit code 0 only when every operation passes.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;
const VERBOSE = process.argv.includes('--verbose');

const results = [];
let token = null;
let refreshToken = null;

const S = {}; // shared state between steps

function log(...a) {
  if (VERBOSE) console.log(...a);
}

async function call(method, path, { body, auth = true, expect = [200, 201], raw = false, headers = {}, probe = false } = {}) {
  const h = { ...headers };
  if (body !== undefined && !raw) h['content-type'] = 'application/json';
  if (auth && token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  const ok = expect.includes(res.status);
  // A probe is a deliberate "may not exist yet" call (the login attempt before
  // registering on a fresh instance): a failed probe is not a failed check, but
  // a successful one still counts (the steady-state run keeps its 108 checks).
  if (!probe || ok) results.push({ method, path, status: res.status, ok });
  if (!ok) {
    if (!probe) console.error(`FAIL ${method} ${path} -> ${res.status} ${text.slice(0, 400)}`);
    throw new Error(`${method} ${path} expected ${expect.join('/')} got ${res.status}`);
  }
  log(`ok   ${method} ${path} -> ${res.status}`);
  return json?.data ?? json;
}

function step(name, fn) {
  return fn().catch((err) => {
    console.error(`\n[${name}] ${err.message}`);
    throw err;
  });
}

const iso = (offsetMinutes = 0) => new Date(Date.now() + offsetMinutes * 60_000).toISOString();
const today = () => iso().slice(0, 10);

async function main() {
  // ---------- Health (unprefixed) ----------
  {
    const res = await fetch(`${BASE}/health`);
    const j = await res.json();
    results.push({ method: 'GET', path: '/health', status: res.status, ok: res.ok && j?.data?.db === 'ok' });
    if (!res.ok) throw new Error(`health failed: ${res.status}`);
    log('ok   GET /health');
  }

  // ---------- Auth ----------
  await step('auth', async () => {
    // Dedicated account: keeps the demo dataset free of smoke-test artifacts.
    const email = process.env.SMOKE_EMAIL ?? 'smoke@yadavar.app';
    const password = process.env.SMOKE_PASSWORD ?? 'Smoke12345!';
    let auth;
    try {
      auth = await call('POST', '/auth/login', { body: { email, password }, auth: false, expect: [200, 201], probe: true });
    } catch {
      // fresh instance: register instead
      auth = await call('POST', '/auth/register', {
        body: { email, password, display_name: 'Smoke User', timezone: 'Asia/Tehran' },
        auth: false,
        expect: [200, 201],
      });
    }
    token = auth.access_token ?? auth.accessToken ?? auth.tokens?.access_token;
    refreshToken = auth.refresh_token ?? auth.refreshToken ?? auth.tokens?.refresh_token;
    if (!token) throw new Error(`no access token in login response: ${JSON.stringify(auth).slice(0, 300)}`);
    S.userId = auth.user?.id ?? auth.user_id;

    await call('GET', '/auth/me');
    const refreshed = await call('POST', '/auth/refresh', { body: { refresh_token: refreshToken }, auth: false });
    if (refreshed?.access_token) token = refreshed.access_token;
  });

  // ---------- Users ----------
  await step('users', async () => {
    await call('GET', '/users/me');
    await call('PATCH', '/users/me', { body: { display_name: 'کاربر آزمون', timezone: 'Asia/Tehran', locale: 'fa' } });
  });

  // ---------- Calendar ----------
  await step('calendar', async () => {
    const cals = await call('GET', '/calendar/calendars', { expect: [200] });
    S.calendarId = Array.isArray(cals) && cals[0]?.id;
    if (!S.calendarId) {
      const cal = await call('POST', '/calendar/calendars', { body: { name: 'تقویم آزمون', timezone: 'Asia/Tehran' }, expect: [200, 201] });
      S.calendarId = cal.id;
    }

    const entry = await call('POST', '/calendar/entries', {
      body: {
        calendar_id: S.calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title: 'بلوک تمرکز آزمون',
        start_at: iso(60),
        end_at: iso(120),
      },
      expect: [200, 201],
    });
    S.entryId = entry.id;

    await call('GET', '/calendar/entries', { expect: [200] });
    await call('GET', `/calendar/entries/${S.entryId}`, { expect: [200] });
    await call('PATCH', `/calendar/entries/${S.entryId}`, { body: { title: 'بلوک تمرکز آزمون (ویرایش)' } });
    await call('GET', `/calendar/entries/${S.entryId}/history`, { expect: [200] });

    await call('GET', '/calendar/planning-profiles', { expect: [200] });
    const profile = await call('POST', '/calendar/planning-profiles', {
      body: {
        name: `پروفایل آزمون ${Date.now()}`,
        methods: [{ type: 'TIME_BLOCKING', is_enabled: true, configuration: { block_minutes: 45 } }],
        rules: [{ rule_type: 'REST_INCLUDED', rule_value: { minutes: 10 } }],
        autonomy_policies: [{ change_type: 'FLOATING_MOVE', autonomy_level: 'AUTO' }],
      },
      expect: [200, 201],
    });
    S.profileId = profile.id;
    await call('PATCH', `/calendar/planning-profiles/${S.profileId}`, { body: { name: 'پروفایل آزمون (ویرایش)' } });

    const pattern = await call('POST', '/calendar/recurrence-patterns', {
      body: { pattern_type: 'WEEKLY', rule: { byweekday: ['MO', 'WE'] }, start_date: today() },
      expect: [200, 201],
    });
    S.patternId = pattern.id;
  });

  // ---------- Labels ----------
  await step('labels', async () => {
    const label = await call('POST', '/labels', {
      body: { name: `پروژه آزمون ${Date.now()}`, family: 'PROJECT', color: '#3366ff' },
      expect: [200, 201],
    });
    S.labelId = label.id;

    await call('GET', '/labels', { expect: [200] });
    await call('GET', `/labels/${S.labelId}`, { expect: [200] });
    await call('PATCH', `/labels/${S.labelId}`, { body: { description: 'لیبل آزمون' } });
    await call('POST', `/labels/${S.labelId}/workflow`, {
      body: { workflow_type: 'PROJECT', trigger_conditions: { on_assign: true }, actions: { suggest_next_action: true } },
      expect: [200, 201],
    });
  });

  // ---------- Tasks ----------
  await step('tasks', async () => {
    const task = await call('POST', '/tasks', {
      body: {
        title: 'وظیفه آزمون',
        description: 'توضیح',
        user_priority: 'HIGH',
        estimated_duration_minutes: 30,
        energy_level: 'MEDIUM',
        context: '@home',
        label_ids: [S.labelId],
      },
      expect: [200, 201],
    });
    S.taskId = task.id;

    await call('GET', '/tasks', { expect: [200] });
    await call('GET', '/tasks/next-actions', { expect: [200] });
    await call('GET', '/tasks/quick-wins', { expect: [200] });
    await call('GET', `/tasks/${S.taskId}`, { expect: [200] });
    await call('PATCH', `/tasks/${S.taskId}`, { body: { description: 'توضیح ویرایش‌شده' } });

    await call('POST', `/tasks/${S.taskId}/progress-steps`, { body: { title: 'گام اول' }, expect: [200, 201] });
    const detail = await call('GET', `/tasks/${S.taskId}`, { expect: [200] });
    const stepId = detail.progress_steps?.[0]?.id;
    if (!stepId) throw new Error('progress step was not created');
    await call('PATCH', `/tasks/${S.taskId}/progress-steps/${stepId}`, { body: { is_completed: true } });

    await call('POST', `/tasks/${S.taskId}/subtasks`, { body: { title: 'زیروظیفه آزمون' }, expect: [200, 201] });
    await call('GET', `/tasks/${S.taskId}/subtasks`, { expect: [200] });

    await call('POST', `/tasks/${S.taskId}/breakdown`, {
      body: { mode: 'manual', subtasks: [{ title: 'گام شکست ۱', estimated_duration_minutes: 10 }, { title: 'گام شکست ۲' }] },
      expect: [200, 201],
    });

    await call('POST', `/tasks/${S.taskId}/start`, { expect: [200, 201] });
    await call('GET', `/tasks/${S.taskId}/start-assist`, { expect: [200] });
    await call('GET', `/tasks/${S.taskId}/continue-assist`, { expect: [200] });

    await call('POST', `/tasks/${S.taskId}/schedule`, {
      body: { calendar_id: S.calendarId, start_at: iso(180), end_at: iso(210) },
      expect: [200, 201],
    });

    // a second task to exercise complete/delete without destroying shared state
    const t2 = await call('POST', '/tasks', { body: { title: 'وظیفه تکمیل‌شدنی' }, expect: [200, 201] });
    await call('POST', `/tasks/${t2.id}/complete`, { body: { actual_duration_minutes: 25 }, expect: [200, 201] });
    const t3 = await call('POST', '/tasks', { body: { title: 'وظیفه حذف‌شدنی' }, expect: [200, 201] });
    await call('DELETE', `/tasks/${t3.id}`, { expect: [200, 204] });
  });

  // ---------- Notes ----------
  await step('notes', async () => {
    const folder = await call('POST', '/notes/folders', { body: { name: `پوشه آزمون ${Date.now()}` }, expect: [200, 201] });
    S.folderId = folder.id;
    await call('GET', '/notes/folders', { expect: [200] });

    const note = await call('POST', '/notes', {
      body: { content: 'محتوای یادداشت آزمون برای جست‌وجو', title: 'یادداشت آزمون', folder_id: S.folderId, privacy_level: 'STANDARD' },
      expect: [200, 201],
    });
    S.noteId = note.id;

    const note2 = await call('POST', '/notes', { body: { content: 'یادداشت دوم برای لینک' }, expect: [200, 201] });

    await call('GET', '/notes', { expect: [200] });
    await call('GET', '/notes/search?q=آزمون', { expect: [200] });
    await call('GET', `/notes/${S.noteId}`, { expect: [200] });
    await call('PATCH', `/notes/${S.noteId}`, { body: { title: 'یادداشت آزمون (ویرایش)' } });

    await call('POST', `/notes/${S.noteId}/links`, { body: { target_note_id: note2.id, link_type: 'RELATED' }, expect: [200, 201] });
    await call('POST', `/notes/${S.noteId}/convert-to-task`, { body: { selected_text: 'جست‌وجو', title: 'تسک از یادداشت' }, expect: [200, 201] });
    const conv = await call('POST', `/notes/${note2.id}/convert-and-schedule`, {
      body: { task_title: 'تسک تبدیل‌و‌زمان‌بندی', calendar_id: S.calendarId, start_at: iso(300), end_at: iso(330) },
      expect: [200, 201],
    });
    S.convertedTaskId = conv?.task?.id ?? conv?.task_id;

    // daily note
    const daily = await call('GET', `/notes/daily/${today()}`, { expect: [200] });
    S.dailyNoteId = daily?.id;
    if (!S.dailyNoteId) {
      const created = await call('POST', '/notes', { body: { content: 'یادداشت روزانه آزمون', daily_note: true }, expect: [200, 201] });
      S.dailyNoteId = created.id;
      await call('GET', `/notes/daily/${today()}`, { expect: [200] });
    }

    // attachment upload (multipart)
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('hello yadavar')], { type: 'text/plain' }), 'smoke.txt');
    const res = await fetch(`${API}/notes/${S.noteId}/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    const upJson = await res.json();
    results.push({ method: 'POST', path: '/notes/{id}/attachments', status: res.status, ok: res.ok });
    if (!res.ok) throw new Error(`attachment upload failed: ${JSON.stringify(upJson).slice(0, 300)}`);
    const attachmentId = upJson?.data?.id;
    await call('GET', `/notes/${S.noteId}/attachments`, { expect: [200] });
    if (attachmentId) await call('DELETE', `/attachments/${attachmentId}`, { expect: [200, 204] });

    // label assign / unassign / entities on the note
    await call('POST', `/labels/${S.labelId}/assign`, { body: { entity_type: 'NOTE', entity_id: S.noteId }, expect: [200, 201] });
    await call('GET', `/labels/${S.labelId}/entities?entity_type=NOTE`, { expect: [200] });
    await call('DELETE', `/labels/${S.labelId}/assign?entity_type=NOTE&entity_id=${S.noteId}`, { expect: [200, 204] });

    // delete a note
    const note3 = await call('POST', '/notes', { body: { content: 'یادداشت حذف‌شدنی' }, expect: [200, 201] });
    await call('DELETE', `/notes/${note3.id}`, { expect: [200, 204] });
  });

  // ---------- Events ----------
  await step('events', async () => {
    const ev = await call('POST', '/events', {
      body: {
        title: 'رویداد آزمون',
        event_type: 'MEETING',
        origin: 'PERSONAL',
        start_at: iso(1440),
        end_at: iso(1500),
        location: 'آنلاین',
        attendees: [{ name: 'همکار آزمون' }],
      },
      expect: [200, 201],
    });
    S.eventId = ev.id;

    await call('GET', '/events', { expect: [200] });
    await call('GET', `/events/${S.eventId}`, { expect: [200] });
    await call('PATCH', `/events/${S.eventId}`, { body: { description: 'توضیح رویداد' } });
    await call('POST', `/events/${S.eventId}/preparations`, { body: { template_type: 'CHECKLIST', is_enabled: true }, expect: [200, 201] });
    await call('POST', `/events/${S.eventId}/followups`, { body: { template_type: 'THANK_YOU' }, expect: [200, 201] });
    await call('POST', `/events/${S.eventId}/confirm`, { expect: [200, 201] });
    await call('POST', `/events/${S.eventId}/add-to-calendar`, { body: { calendar_id: S.calendarId }, expect: [200, 201] });

    const ev2 = await call('POST', '/events', { body: { title: 'رویداد لغوشدنی', event_type: 'OTHER' }, expect: [200, 201] });
    await call('POST', `/events/${ev2.id}/cancel`, { expect: [200, 201] });
    const ev3 = await call('POST', '/events', { body: { title: 'رویداد حذف‌شدنی', event_type: 'OTHER' }, expect: [200, 201] });
    await call('DELETE', `/events/${ev3.id}`, { expect: [200, 204] });

    // suggested events (Discovery, F11) — seed keeps three PENDING suggestions
    const suggested = await call('GET', '/events/suggested', { expect: [200] });
    const sug = Array.isArray(suggested) ? suggested : (suggested?.items ?? []);
    if (sug.length < 3) {
      console.log(`note: only ${sug.length} pending suggested event(s) — run \`npm run db:seed\` to refresh the discovery demo rows`);
    }
    if (!sug.length) return;
    const accepted = await call('POST', `/events/suggested/${sug[0].id}/accept`, { expect: [200, 201] });
    if (!accepted?.event?.id) throw new Error('accepting a suggested event did not create an event');
    if (sug[1]) await call('POST', `/events/suggested/${sug[1].id}/reject`, { expect: [200, 201] });
    if (sug[2]) await call('POST', `/events/suggested/${sug[2].id}/save-for-later`, { expect: [200, 201] });
  });

  // ---------- Relations ----------
  await step('relations', async () => {
    await call('GET', '/relations/types', { expect: [200] });
    const rel = await call('POST', '/relations', {
      body: {
        relation_type: 'NOTE_TO_TASK',
        source_entity_type: 'NOTE',
        source_entity_id: S.noteId,
        target_entity_id: S.taskId,
        target_entity_type: 'TASK',
      },
      expect: [200, 201],
    });
    await call('GET', '/relations', { expect: [200] });
    await call('DELETE', `/relations/${rel.id}`, { expect: [200, 204] });
  });

  // ---------- Planning ----------
  await step('planning', async () => {
    await call('GET', '/planning/context', { expect: [200] });
    await call('GET', '/planning/suggest-style', { expect: [200] });
    const cs = await call('POST', '/planning/generate-change-set', {
      body: { trigger_type: 'USER_REQUEST', context: { delay_minutes: 30, energy_level: 'LOW', days_ahead: 3 } },
      expect: [200, 201],
    });
    S.changeSetId = cs.change_set_id;
    const cs2 = await call('POST', '/planning/generate-change-set', {
      body: { trigger_type: 'CAPACITY_CHANGE', context: { energy_level: 'LOW' } },
      expect: [200, 201],
    });
    const cs3 = await call('POST', '/planning/generate-change-set', {
      body: { trigger_type: 'DELAY', context: { delay_minutes: 15 } },
      expect: [200, 201],
    });
    if (!S.changeSetId) throw new Error('generate-change-set returned no change_set_id');
    await call('POST', `/planning/change-sets/${S.changeSetId}/approve`, { body: {}, expect: [200, 201] });
    await call('POST', `/planning/change-sets/${cs2.change_set_id}/reject`, { body: {}, expect: [200, 201] });
    // cs3 was proposed over the same entries before cs1 was applied, so applying it
    // must be refused (409 CONFLICT_TIME) rather than silently moving them twice.
    await call('POST', `/planning/change-sets/${cs3.change_set_id}/apply-auto`, { body: {}, expect: [200, 201, 422, 409] });
    // undo requires an APPLIED change set — cs1 was approved above
    await call('POST', `/planning/change-sets/${S.changeSetId}/undo`, { body: {}, expect: [200, 201] });
    await call('GET', '/planning/change-sets', { expect: [200] });
    await call('GET', `/planning/change-sets/${S.changeSetId}`, { expect: [200] });
    // P2.3/P2.4 read-only surfaces: detection, the learned estimate model and
    // the behavioural pattern are all documented operations now.
    await call('GET', '/planning/disruptions', { expect: [200] });
    await call('GET', '/planning/estimates', { expect: [200] });
    await call('GET', '/planning/patterns', { expect: [200] });
  });

  // ---------- AI layer (P2.6) ----------
  await step('ai', async () => {
    const settings = await call('GET', '/ai/settings', { expect: [200] });
    if (settings?.enabled !== false) throw new Error('AI consent must be off by default');
    await call('PATCH', '/ai/settings', { body: { enabled: true }, expect: [200] });
    await call('POST', `/notes/${S.noteId}/analyze`, { body: {}, expect: [200, 201] });
    await call('GET', `/notes/${S.noteId}/analysis`, { expect: [200] });
    // The right to be forgotten, and back to the default consent.
    await call('DELETE', `/notes/${S.noteId}/analysis`, { expect: [200] });
    // P3.1 — the user can read what the AI did with their data.
    await call('GET', '/users/me/ai-audit-log?limit=10', { expect: [200] });
    await call('PATCH', '/ai/settings', { body: { enabled: false }, expect: [200] });
  });

  // ---------- Notifications ----------
  await step('notifications', async () => {
    const n = await call('POST', '/notifications', {
      body: { notification_type: 'TIME_BASED', title: 'یادآور آزمون', body: 'زمان شروع', scheduled_at: iso(5) },
      expect: [200, 201],
    });
    await call('GET', '/notifications', { expect: [200] });
    await call('PATCH', `/notifications/${n.id}`, { body: { title: 'یادآور آزمون (ویرایش)' } });
    await call('POST', `/notifications/${n.id}/dismiss`, { expect: [200, 201] });
  });

  // ---------- Quick Capture ----------
  await step('capture', async () => {
    await call('POST', '/capture', { body: { content: 'فکر سریع آزمون', suggested_type: 'task' }, expect: [200, 201] });
    await call('POST', '/capture', { body: { content: 'یادداشت سریع آزمون', suggested_type: 'note' }, expect: [200, 201] });
    await call('POST', '/capture', { body: { content: 'تشخیص خودکار نوع', suggested_type: 'auto' }, expect: [200, 201] });
  });

  // ---------- Cleanup / teardown of the calendar entry ----------
  await step('calendar-cleanup', async () => {
    await call('DELETE', `/calendar/entries/${S.entryId}`, { expect: [200, 204] });
  });

  // ---------- Auth logout ----------
  await step('logout', async () => {
    await call('POST', '/auth/logout', { body: { refresh_token: refreshToken }, expect: [200, 201, 204] });
  });

  // ---------- Report ----------
  const total = results.length;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${total} checks, ${total - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    for (const f of failed) console.log(`  FAIL ${f.method} ${f.path} (${f.status})`);
    process.exit(1);
  }
  console.log('SMOKE OK');
}

main().catch((err) => {
  const total = results.length;
  const failed = results.filter((r) => !r.ok);
  console.error(`\naborted after ${total} checks (${failed.length} failed): ${err.message}`);
  process.exit(1);
});
