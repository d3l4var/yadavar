#!/usr/bin/env node
/**
 * Give the demo account a known baseline.
 *
 * The Playwright suite shares one account, and several specs read data they did not
 * create: the ranking surface needs a rankable task, the calendar test needs a timed
 * block this week, the daily-note test needs today's note to exist. Over enough runs
 * those tasks get completed, rejected, cancelled and deleted, and the suite starts
 * failing for reasons that have nothing to do with the code — the account simply ran dry.
 *
 * This script is idempotent: it tops the account up to a baseline and leaves everything
 * else alone. Run it before a full suite, or after a destructive test run.
 *
 *   node scripts/seed-demo.mjs [--base http://127.0.0.1:3000]
 */

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const BASE = arg('--base', process.env.SEED_BASE ?? 'http://127.0.0.1:3000');
const API = `${BASE}/api/v1`;
const EMAIL = process.env.E2E_EMAIL ?? 'demo@yadavar.app';
const PASSWORD = process.env.E2E_PASSWORD ?? 'Demo12345!';

let token = '';

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: res.status, ok: res.ok, data: json?.data ?? null, text };
}

const stamp = () => Date.now();

async function main() {
  let login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  if (!login.ok) {
    // A fresh install has no demo account yet: create it with the same
    // credentials so seeding works on a clean database too.
    const registered = await call('POST', '/auth/register', {
      email: EMAIL,
      password: PASSWORD,
      display_name: 'Demo User',
      timezone: 'Asia/Tehran',
    });
    if (!registered.ok) {
      console.error(`login failed (${login.status}) and registration failed (${registered.status}): ${registered.text.slice(0, 120)}`);
      process.exit(1);
    }
    token = registered.data.access_token;
  } else {
    token = login.data.access_token;
  }
  console.log(`seeding ${EMAIL} on ${BASE}\n`);

  // ---- calendar first: a SCHEDULED seed task needs a block to sit in ------
  const calendars = await call('GET', '/calendar/calendars');
  const calendarId = Array.isArray(calendars.data) ? calendars.data[0]?.id : null;

  // ---- tasks: one per status the UI surfaces depend on --------------------
  // POST /tasks always creates INBOX — `status` in the body is not a create
  // field. A status is a lifecycle transition: READY/BLOCKED go through PATCH
  // (reopen / obstacle) and SCHEDULED through POST /tasks/:id/schedule with a
  // real block, so the seeded task is in the same shape the UI reads.
  const tasks = await call('GET', '/tasks?limit=100');
  const live = Array.isArray(tasks.data) ? tasks.data : [];
  const byStatus = (status) => live.filter((task) => task.status === status).length;

  const wanted = [
    { status: 'READY', title: 'مرور هفتگی', priority: 'HIGH' },
    { status: 'READY', title: 'نوشتن گزارش', priority: 'MEDIUM' },
    { status: 'INBOX', title: 'ایدهٔ تازه', priority: 'LOW' },
    { status: 'SCHEDULED', title: 'تماس با تیم', priority: 'MEDIUM' },
    { status: 'BLOCKED', title: 'مانتاژ ویدیو', priority: 'HIGH' },
  ];

  for (const item of wanted) {
    if (byStatus(item.status) >= 2) continue;
    const created = await call('POST', '/tasks', {
      title: `${item.title} (seed ${stamp()})`,
      user_priority: item.priority,
    });
    if (!created.ok) {
      console.log(`FAIL task ${item.status} ${item.title} — create ${created.status}`);
      continue;
    }
    let ok = true;
    let note = '';
    if (item.status === 'READY' || item.status === 'BLOCKED') {
      const moved = await call('PATCH', `/tasks/${created.data.id}`, { status: item.status });
      ok = moved.ok;
      if (!ok) note = ` — patch ${moved.status}`;
    } else if (item.status === 'SCHEDULED') {
      if (!calendarId) {
        ok = false;
        note = ' — no calendar';
      } else {
        const start = new Date(Date.now() + 24 * 3600_000);
        start.setMinutes(0, 0, 0);
        const scheduled = await call('POST', `/tasks/${created.data.id}/schedule`, {
          calendar_id: calendarId,
          start_at: start.toISOString(),
          end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
        });
        ok = scheduled.ok;
        if (!ok) note = ` — schedule ${scheduled.status}`;
      }
    }
    console.log(`${ok ? 'ok  ' : 'FAIL'} task ${item.status} ${item.title}${note}`);
  }

  // ---- calendar: a timed block this week ----------------------------------
  if (calendarId) {
    const now = new Date();
    const start = new Date(now.getTime() + 2 * 3600_000);
    const entries = await call('GET', `/calendar/entries?start_date=${now.toISOString()}&end_date=${new Date(now.getTime() + 7 * 86_400_000).toISOString()}&limit=100`);
    const hasBlock = Array.isArray(entries.data) && entries.data.some((entry) => entry.entry_type === 'FIXED_COMMITMENT');
    if (!hasBlock) {
      const created = await call('POST', '/calendar/entries', {
        calendar_id: calendarId,
        entry_type: 'FIXED_COMMITMENT',
        title: `جلسهٔ تیم (seed ${stamp()})`,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 3600_000).toISOString(),
      });
      console.log(`${created.ok ? 'ok  ' : 'FAIL'} calendar block`);
    } else {
      console.log('ok   calendar already has a fixed block this week');
    }
  } else {
    console.log('FAIL no calendar on the account');
  }

  // ---- today's daily note (the API creates it on demand) ------------------
  const today = new Date().toISOString().slice(0, 10);
  const note = await call('GET', `/notes/daily/${today}`);
  console.log(`${note.ok ? 'ok  ' : 'FAIL'} daily note for ${today}`);

  console.log('\ndone');
}

main().catch((error) => {
  console.error(`seed aborted: ${error.message}`);
  process.exit(2);
});
