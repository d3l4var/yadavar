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
  const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  if (!login.ok) {
    console.error(`login failed: ${login.status} ${login.text.slice(0, 120)}`);
    process.exit(1);
  }
  token = login.data.access_token;
  console.log(`seeding ${EMAIL} on ${BASE}\n`);

  // ---- tasks: one per status the UI surfaces depend on --------------------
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
      status: item.status,
    });
    console.log(`${created.ok ? 'ok  ' : 'FAIL'} task ${item.status} ${item.title}`);
  }

  // ---- calendar: a timed block this week ----------------------------------
  const calendars = await call('GET', '/calendar/calendars');
  const calendarId = Array.isArray(calendars.data) ? calendars.data[0]?.id : null;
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
