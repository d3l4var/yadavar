/**
 * Probes for multi-day spans and labels on calendar entries / events.
 * Run inside the container: node scripts/probe-multiday-labels.mjs
 */
const BASE = process.env.API_BASE ?? 'http://127.0.0.1:3000/api/v1';

let token = '';
let pass = 0;
let fail = 0;

const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text };
}

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

async function main() {
  // A dedicated account keeps the probe independent of whatever the demo user
  // happens to contain.
  const email = `probe-md-${Date.now()}@yadavar.test`;
  const registered = await call('POST', '/auth/register', {
    email,
    password: 'Probe12345!',
    display_name: 'Probe MultiDay',
    timezone: 'Asia/Tehran',
  });
  if (registered.status !== 201) throw new Error(`register failed: ${registered.status} ${registered.text}`);
  token = registered.json.data.access_token;

  const calendars = await call('GET', '/calendar/calendars');
  let calendarId = calendars.json?.data?.[0]?.id;
  if (!calendarId) {
    const createdCal = await call('POST', '/calendar/calendars', { name: 'Probe', timezone: 'Asia/Tehran' });
    calendarId = createdCal.json.data.id;
  }

  const labelA = (await call('POST', '/labels', { name: `probe-a-${Date.now()}`, family: 'CONTEXT' })).json.data;
  const labelB = (await call('POST', '/labels', { name: `probe-b-${Date.now()}`, family: 'CONTEXT' })).json.data;

  // ---------- 1. multi-day block ----------
  // Anchor the block on the 10th of next month: a block built from "tomorrow"
  // crosses a month boundary in the last days of a month, and the month-view
  // summary clips it to two buckets — failing a probe that is about multi-day
  // spreading, not about month edges.
  const start = new Date();
  start.setMonth(start.getMonth() + 1, 10);
  start.setHours(9, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 3); // spans start..start+3 → 3 full days + boundary
  end.setHours(18, 0, 0, 0);

  const created = await call('POST', '/calendar/entries', {
    calendar_id: calendarId,
    entry_type: 'PROTECTED_TIME',
    title: `بلوک چندروزه ${Date.now()}`,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    label_ids: [labelA.id, labelB.id],
  });
  check('multi-day block is created', created.status === 201, `status ${created.status}`);
  const entry = created.json?.data;
  check('block carries its labels', (entry?.labels ?? []).length === 2, `${(entry?.labels ?? []).length} labels`);

  // each covered day must return the block from the day-window query
  let daysSeen = 0;
  for (let i = 0; i < 4; i += 1) {
    const day = new Date(start);
    day.setDate(day.getDate() + i);
    const from = new Date(day);
    from.setHours(0, 0, 0, 0);
    const to = new Date(day);
    to.setHours(23, 59, 59, 999);
    const listed = await call(
      'GET',
      `/calendar/entries?start_date=${from.toISOString()}&end_date=${to.toISOString()}&limit=100`,
    );
    const hit = (listed.json?.data ?? []).some((row) => row.id === entry.id);
    if (hit) daysSeen += 1;
  }
  check('block appears on every day it covers', daysSeen === 4, `${daysSeen}/4 days`);

  // an entry that started before the window but overlaps it must still be found
  const midWindow = new Date(start);
  midWindow.setDate(midWindow.getDate() + 2);
  midWindow.setHours(0, 0, 0, 0);
  const midEnd = new Date(midWindow);
  midEnd.setHours(23, 59, 59, 999);
  const overlap = await call(
    'GET',
    `/calendar/entries?start_date=${midWindow.toISOString()}&end_date=${midEnd.toISOString()}&limit=100`,
  );
  check(
    'overlap query finds an entry that started earlier',
    (overlap.json?.data ?? []).some((row) => row.id === entry.id),
  );

  // summary must bucket the block into every covered day
  const anchor = dayKey(start);
  const summary = await call('GET', `/calendar/summary?view=month&anchor=${anchor}`);
  const buckets = summary.json?.data?.buckets ?? [];
  const covered = buckets.filter((b) => b.entry_count > 0 && b.ranges?.some((r) => r.title === entry.title));
  check('summary spreads the block across days', covered.length >= 3, `${covered.length} buckets`);

  // ---------- 2. labels on update ----------
  const updated = await call('PATCH', `/calendar/entries/${entry.id}`, { label_ids: [labelB.id] });
  check(
    'block labels can be replaced on edit',
    (updated.json?.data?.labels ?? []).length === 1 && updated.json.data.labels[0].id === labelB.id,
    `${(updated.json?.data?.labels ?? []).length} label(s)`,
  );
  const cleared = await call('PATCH', `/calendar/entries/${entry.id}`, { label_ids: [] });
  check('block labels can be cleared', (cleared.json?.data?.labels ?? []).length === 0);

  await call('DELETE', `/calendar/entries/${entry.id}`);

  // ---------- 3. events: labels + edit ----------
  const eventStart = new Date();
  eventStart.setDate(eventStart.getDate() + 2);
  eventStart.setHours(10, 0, 0, 0);
  const eventEnd = new Date(eventStart.getTime() + 2 * 3600 * 1000);

  const event = await call('POST', '/events', {
    title: `رویداد آزمایشی ${Date.now()}`,
    event_type: 'MEETING',
    origin: 'PERSONAL',
    commitment_status: 'TENTATIVE',
    start_at: eventStart.toISOString(),
    end_at: eventEnd.toISOString(),
    label_ids: [labelA.id],
  });
  check('event is created with a label', event.status === 201 && (event.json?.data?.labels ?? []).length === 1);

  const eventId = event.json?.data?.id;
  const patched = await call('PATCH', `/events/${eventId}`, {
    title: 'رویداد ویرایش‌شده',
    location: 'سالن جلسات',
    label_ids: [labelB.id],
    requires_confirmation: true,
  });
  check(
    'event can be edited',
    patched.status === 200 && patched.json?.data?.title === 'رویداد ویرایش‌شده' && patched.json?.data?.location === 'سالن جلسات',
    `status ${patched.status}`,
  );
  check(
    'event labels change on edit',
    (patched.json?.data?.labels ?? []).length === 1 && patched.json.data.labels[0].id === labelB.id,
  );

  await call('DELETE', `/events/${eventId}`);

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
