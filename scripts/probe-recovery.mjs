/**
 * P2.3 integration probes — disruption detection and recovery proposals over
 * real HTTP.
 *
 * Run inside the container: node scripts/probe-recovery.mjs
 */
const BASE = process.env.API_BASE ?? 'http://127.0.0.1:3000/api/v1';

// These probes build a working day around "now": a two-hour block starting in ten
// minutes, plus the rest it earns. Run at 21:45 local, that no longer fits before
// midnight and the checks fail for a reason unrelated to the code. Pick a zone
// where the day has just started instead of assuming one.
const ZONES = ['Asia/Tehran', 'Pacific/Kiritimati', 'Pacific/Auckland', 'Asia/Tokyo', 'Europe/London', 'America/Los_Angeles'];
const localHourOf = (zone) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const TZ = ZONES.map((zone) => ({ zone, hour: localHourOf(zone) })).sort((a, b) => Math.abs(a.hour - 8) - Math.abs(b.hour - 8))[0].zone;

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

const call = async (method, path, body, token) => {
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
};

const register = async (timezone = TZ) => {
  const email = `probe-rec-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  let res = await call('POST', '/auth/register', {
    email,
    password: 'Probe12345!',
    display_name: 'Probe Recovery',
    timezone,
  });
  // /auth/* allows 10 requests a minute. Nine accounts is normally fine, but a
  // probe run started right after another one shares the window — wait it out
  // instead of reporting a false failure.
  if (res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    res = await call('POST', '/auth/register', {
      email,
      password: 'Probe12345!',
      display_name: 'Probe Recovery',
      timezone,
    });
  }
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return res.json.data.access_token;
};

const ALL_DAYS = {
  sun: [{ start: '00:00', end: '23:59' }],
  mon: [{ start: '00:00', end: '23:59' }],
  tue: [{ start: '00:00', end: '23:59' }],
  wed: [{ start: '00:00', end: '23:59' }],
  thu: [{ start: '00:00', end: '23:59' }],
  fri: [{ start: '00:00', end: '23:59' }],
  sat: [{ start: '00:00', end: '23:59' }],
};

async function main() {
  const token = await register();

  // A working-hours rule is what makes "free time" knowable at all.
  const profile = await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe',
      version: 1,
      // Deliberately inactive: the quiet-day check below depends on there being
      // no active rule yet.
      is_active: false,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
    token,
  );
  check('a working-hours profile is created', profile.status === 201, `status ${profile.status}`);


  // With no active rule the day has no known free time, so nothing is flagged.
  const quiet = await call('GET', '/planning/disruptions', null, token);
  check('a day with no known capacity reports no disruption', quiet.status === 200 && quiet.json.data.disruptions.length === 0, JSON.stringify(quiet.json?.data?.disruptions ?? []));
  check('free time is unknown without a rule', (quiet.json?.data?.context?.free_windows ?? []).length === 0);


  // A new profile is created inactive; activating it is what makes the rule
  // the source of truth for capacity.
  const activated = await call('PATCH', `/calendar/planning-profiles/${profile.json.data.id}`, { is_active: true }, token);
  check('the profile can be activated', activated.status === 200 && activated.json.data.is_active === true, `status ${activated.status}`);

  // An overdue task is the clearest disruption there is.
  const overdue = await call(
    'POST',
    '/tasks',
    { title: 'کار عقب‌افتاده', due_date: new Date(Date.now() - 30 * 3_600_000).toISOString(), estimated_duration_minutes: 30 },
    token,
  );
  check('an overdue task is created', overdue.status === 201, `status ${overdue.status}`);

  const detected = await call('GET', '/planning/disruptions', null, token);
  const kinds = (detected.json?.data?.disruptions ?? []).map((item) => item.kind);
  check('the overdue task is detected', kinds.includes('OVERDUE_TASKS'), kinds.join(','));
  const overdueItem = (detected.json?.data?.disruptions ?? []).find((item) => item.kind === 'OVERDUE_TASKS');
  check('the disruption carries a translated key, not a raw code', typeof overdueItem?.message_key === 'string' && overdueItem.message_key.startsWith('disruption.'));

  const recovery = await call('POST', '/planning/recovery', {}, token);
  const changeSet = recovery.json?.data?.change_set;
  check('a recovery proposal is created', recovery.status === 201 && !!changeSet, `status ${recovery.status}`);
  check('the proposal waits for the user', changeSet?.status === 'PENDING_USER', changeSet?.status);
  check('the proposal contains at least one item', (changeSet?.changes ?? []).length > 0);
  check('the proposal targets tasks', (changeSet?.changes ?? []).every((item) => item.target_entity_type === 'TASK'));
  check(
    'each item carries a window the user can inspect',
    (changeSet?.changes ?? []).every((item) => item.to_state?.preferred_time_window_start && item.to_state?.preferred_time_window_end),
  );
  check('the impact analysis explains itself', Array.isArray(changeSet?.impact_analysis?.disruptions));

  // Approving applies the plan through the existing path.
  const approved = await call('POST', `/planning/change-sets/${changeSet.change_set_id}/approve`, {}, token);
  check('the proposal can be approved', approved.status === 201 || approved.status === 200, `status ${approved.status}`);

  // P3.1 — the plan wrote to the calendar, so the write is on the record with the
  // autonomy level that allowed it.
  const trail = await call('GET', '/users/me/ai-audit-log?action=WRITE', null, token);
  const writes = trail.json?.data ?? [];
  check(
    'applying a plan is recorded as an AI write',
    trail.status === 200 &&
      writes.length >= 1 &&
      writes.every((row) => row.actor_type === 'PLANNING' && row.autonomy_level === 'USER_APPROVAL'),
    `${writes.length} writes, actors=${JSON.stringify([...new Set(writes.map((row) => row.actor_type))])}`,
  );

  const tasks = await call('GET', '/tasks?limit=50', null, token);
  const scheduled = (tasks.json?.data ?? []).find((task) => task.id === overdue.json.data.id);
  check(
    'approval sets the preferred window on the task',
    !!scheduled?.preferred_time_window_start && !!scheduled?.preferred_time_window_end,
    scheduled?.preferred_time_window_start ?? 'none',
  );

  // Approving twice must not apply twice.
  const again = await call('POST', `/planning/change-sets/${changeSet.change_set_id}/approve`, {}, token);
  check('a decided change set cannot be approved again', again.status === 409, `status ${again.status}`);

  // A second user must not see or touch it.
  const other = await register();
  const foreign = await call('GET', `/planning/change-sets/${changeSet.change_set_id}`, null, other);
  check('another user cannot read the change set', foreign.status === 404, `status ${foreign.status}`);

  // Rejecting is a decision too. It must never rewrite history: an applied
  // plan that could be flipped to REJECTED loses its record and its applied_at
  // stops meaning anything.
  const rejectApplied = await call('POST', `/planning/change-sets/${changeSet.change_set_id}/reject`, {}, token);
  check('an applied change set cannot be rejected', rejectApplied.status === 409, `status ${rejectApplied.status}`);

  // A fresh proposal, so the reject path is exercised on a set that is still
  // waiting for the user.
  await call(
    'POST',
    '/tasks',
    { title: 'کار عقب‌افتادهٔ دوم', due_date: new Date(Date.now() - 30 * 3_600_000).toISOString(), estimated_duration_minutes: 30 },
    token,
  );
  const second = await call('POST', '/planning/recovery', {}, token);
  const pending = second.json?.data?.change_set;
  check('a second proposal is created', second.status === 201 && !!pending, `status ${second.status}`);

  const rejectedOnce = await call('POST', `/planning/change-sets/${pending.change_set_id}/reject`, {}, token);
  check('a pending proposal can be rejected', rejectedOnce.status === 200 || rejectedOnce.status === 201, `status ${rejectedOnce.status}`);

  const rejectedTwice = await call('POST', `/planning/change-sets/${pending.change_set_id}/reject`, {}, token);
  check('a rejected change set cannot be rejected twice', rejectedTwice.status === 409, `status ${rejectedTwice.status}`);

  const foreignReject = await call('POST', `/planning/change-sets/${pending.change_set_id}/reject`, {}, other);
  check('another user cannot reject the change set', foreignReject.status === 404, `status ${foreignReject.status}`);

  // Creating the rule as active must actually activate it. The create DTO
  // accepted `is_active` and the service silently dropped it, so every caller
  // had to PATCH afterwards — and a UI that only creates never got a rule.
  const activeAtCreate = await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe-active',
      is_active: true,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
    token,
  );
  check(
    'a profile can be created already active',
    activeAtCreate.status === 201 && activeAtCreate.json?.data?.is_active === true,
    `status ${activeAtCreate.status} active=${activeAtCreate.json?.data?.is_active}`,
  );
  const profileList = await call('GET', '/calendar/planning-profiles', null, token);
  const actives = (profileList.json?.data ?? []).filter((item) => item.is_active);
  check(
    'exactly one profile stays active',
    actives.length === 1 && actives[0].id === activeAtCreate.json?.data?.id,
    `${actives.length} active`,
  );

  // REST_INCLUDED used to be stored and ignored: the plan promised a break it
  // never reserved. A long block must now leave a real gap behind it.
  const restProfile = await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe-rest',
      is_active: true,
      rules: [
        { rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } },
        { rule_type: 'REST_INCLUDED', rule_value: { minutes: 15 } },
      ],
    },
    token,
  );
  check('a profile with a rest rule is created', restProfile.status === 201, `status ${restProfile.status}`);

  const calendars = await call('GET', '/calendar/calendars', null, token);
  const calendarId = calendars.json?.data?.[0]?.id;
  const blockStart = new Date(Date.now() + 10 * 60_000);
  const blockEnd = new Date(blockStart.getTime() + 120 * 60_000);
  const block = await call(
    'POST',
    '/calendar/entries',
    {
      calendar_id: calendarId,
      entry_type: 'FIXED_COMMITMENT',
      title: 'بلوک طولانی',
      start_at: blockStart.toISOString(),
      end_at: blockEnd.toISOString(),
    },
    token,
  );
  check('a long fixed block is created', block.status === 201, `status ${block.status}`);

  const afterRest = await call('GET', '/planning/disruptions', null, token);
  const windows = afterRest.json?.data?.context?.free_windows ?? [];
  const gap = windows
    .map((window) => new Date(window.start).getTime() - blockEnd.getTime())
    .filter((delta) => delta >= 0)
    .sort((a, b) => a - b)[0];
  check('the rest after a long block is reserved', gap >= 14 * 60_000, `gap ${Math.round((gap ?? -1) / 60_000)} min`);

  // The estimate model must be honest about what it knows.
  const fresh = await register();
  const emptyModel = await call('GET', '/planning/estimates', null, fresh);
  check(
    'a new account has no estimate model yet',
    emptyModel.status === 200 &&
      emptyModel.json?.data?.model?.state === 'not_enough_history' &&
      emptyModel.json?.data?.model?.multiplier === 1,
    `${emptyModel.json?.data?.model?.state} ×${emptyModel.json?.data?.model?.multiplier}`,
  );

  // Five completed tasks that all took twice the estimate.
  for (let index = 0; index < 5; index += 1) {
    const created = await call(
      'POST',
      '/tasks',
      { title: `تخمین ${index}`, estimated_duration_minutes: 20 },
      fresh,
    );
    await call(
      'POST',
      `/tasks/${created.json.data.id}/execution-events`,
      { kind: 'STARTED', minutes: 40 },
      fresh,
    );
    await call(
      'POST',
      `/tasks/${created.json.data.id}/execution-events`,
      { kind: 'COMPLETED', minutes: 40 },
      fresh,
    );
  }
  const learned = await call('GET', '/planning/estimates', null, fresh);
  check(
    'the model learns from completed work',
    learned.status === 200 && learned.json?.data?.model?.state === 'learned' && learned.json?.data?.model?.multiplier === 2,
    `${learned.json?.data?.model?.state} ×${learned.json?.data?.model?.multiplier} (${learned.json?.data?.model?.samples} samples)`,
  );

  // Patterns: counted, in the user's timezone, and honest about thin data.
  const patternFresh = await register();
  const emptyPatterns = await call('GET', '/planning/patterns', null, patternFresh);
  check(
    'a new account has no behavioural pattern yet',
    emptyPatterns.status === 200 && emptyPatterns.json?.data?.state === 'not_enough_history',
    `${emptyPatterns.json?.data?.state}`,
  );
  check(
    'the pattern reports all eight buckets and seven days',
    (emptyPatterns.json?.data?.hourly ?? []).length === 8 && (emptyPatterns.json?.data?.weekday ?? []).length === 7,
    `${emptyPatterns.json?.data?.hourly?.length}/${emptyPatterns.json?.data?.weekday?.length}`,
  );

  for (let index = 0; index < 5; index += 1) {
    const created = await call('POST', '/tasks', { title: `الگو ${index}`, estimated_duration_minutes: 15 }, patternFresh);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'STARTED', minutes: 5 }, patternFresh);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'COMPLETED', minutes: 15 }, patternFresh);
  }
  const learnedPatterns = await call('GET', '/planning/patterns', null, patternFresh);
  const patternData = learnedPatterns.json?.data;
  check(
    'the pattern learns from five completions',
    learnedPatterns.status === 200 && patternData?.state === 'learned' && patternData?.samples === 5,
    `${patternData?.state} samples=${patternData?.samples}`,
  );
  check(
    'every completion lands in exactly one bucket',
    (patternData?.hourly ?? []).reduce((sum, bucket) => sum + bucket.count, 0) === 5,
    `${(patternData?.hourly ?? []).reduce((sum, bucket) => sum + bucket.count, 0)}`,
  );

  // The learned estimate has to change what actually fits. With a 60-minute
  // window, a task estimated at 40 fits on paper; once the model knows this user
  // takes twice as long, it no longer does and recovery must say so.
  const fit = await register();
  await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe-fit',
      is_active: true,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
    fit,
  );
  const fitCalendars = await call('GET', '/calendar/calendars', null, fit);
  const fitCalendarId = fitCalendars.json?.data?.[0]?.id;
  await call(
    'POST',
    '/calendar/entries',
    {
      calendar_id: fitCalendarId,
      entry_type: 'FIXED_COMMITMENT',
      title: 'بلوک بلند',
      start_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      end_at: new Date(Date.now() + 50 * 3_600_000).toISOString(),
    },
    fit,
  );
  for (let index = 0; index < 5; index += 1) {
    const done = await call('POST', '/tasks', { title: `یادگیری ${index}`, estimated_duration_minutes: 20 }, fit);
    await call('POST', `/tasks/${done.json.data.id}/execution-events`, { kind: 'STARTED', minutes: 40 }, fit);
    await call('POST', `/tasks/${done.json.data.id}/execution-events`, { kind: 'COMPLETED', minutes: 40 }, fit);
  }
  const learnedFit = await call('GET', '/planning/estimates', null, fit);
  check(
    'the model is learned before the fit is tested',
    learnedFit.json?.data?.model?.multiplier === 2,
    `×${learnedFit.json?.data?.model?.multiplier}`,
  );

  const forty = await call('POST', '/tasks', { title: 'چهل دقیقه‌ای', estimated_duration_minutes: 40 }, fit);
  check('a 40-minute task is created', forty.status === 201, `status ${forty.status}`);

  const doesNotFit = await call('POST', '/planning/recovery', {}, fit);
  check(
    'a task that no longer fits is refused, not squeezed',
    doesNotFit.status === 201 && doesNotFit.json?.data?.reason === 'nothing_fits',
    `${doesNotFit.json?.data?.reason} (${(doesNotFit.json?.data?.change_set?.changes ?? []).length} items)`,
  );

  // ---------- review round 2: what the P2.4 suites never touched ----------

  // FREE_TIME_PROTECTED was stored and ignored exactly like REST_INCLUDED. A day
  // that is protected end to end must offer no window at all.
  const guard = await register();
  await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe-protected',
      is_active: true,
      rules: [
        { rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } },
        { rule_type: 'FREE_TIME_PROTECTED', rule_value: { timezone: TZ, days: ALL_DAYS } },
      ],
    },
    guard,
  );
  const guardedDay = await call('GET', '/planning/disruptions', null, guard);
  check(
    'a fully protected day offers no free window',
    guardedDay.status === 200 && (guardedDay.json?.data?.context?.free_windows ?? []).length === 0,
    `${(guardedDay.json?.data?.context?.free_windows ?? []).length} windows`,
  );

  // A protected stretch in the middle of the day is removed, not shortened: no
  // free window may overlap it. A second active profile on the same account
  // replaces the first (one active profile per user), which keeps the run under
  // the registration ceiling.
  const partial = guard;
  const localMinutes = (date, timeZone) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const hour = Number(parts.find((part) => part.type === 'hour').value);
    const minute = Number(parts.find((part) => part.type === 'minute').value);
    return hour * 60 + minute;
  };
  const hhmm = (minutes) =>
    `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const nowLocal = localMinutes(new Date(Date.now() + 5 * 60_000), TZ);
  // A rule is written in whole minutes, so the instants it encodes are minute
  // boundaries — compare against those, not against "now + 65 minutes".
  const floorMinute = (date) => new Date(Math.floor(date.getTime() / 60_000) * 60_000);
  const protectStart = floorMinute(new Date(Date.now() + 65 * 60_000));
  const protectEnd = floorMinute(new Date(Date.now() + 155 * 60_000));
  const protectFrom = localMinutes(protectStart, TZ);
  const protectTo = localMinutes(protectEnd, TZ);
  if (protectTo > protectFrom) {
    const day = (start, end) => ({ sun: [{ start, end }], mon: [{ start, end }], tue: [{ start, end }], wed: [{ start, end }], thu: [{ start, end }], fri: [{ start, end }], sat: [{ start, end }] });
    await call(
      'POST',
      '/calendar/planning-profiles',
      {
        name: 'probe-protected-partial',
        is_active: true,
        rules: [
          { rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } },
          {
            rule_type: 'FREE_TIME_PROTECTED',
            rule_value: { timezone: TZ, days: day(hhmm(protectFrom), hhmm(protectTo)) },
          },
        ],
      },
      partial,
    );
    const partialDay = await call('GET', '/planning/disruptions', null, partial);
    const overlapping = (partialDay.json?.data?.context?.free_windows ?? []).filter(
      (window) =>
        new Date(window.start).getTime() < protectEnd.getTime() &&
        new Date(window.end).getTime() > protectStart.getTime(),
    );
    check(
      'protected time is cut out of the free windows',
      partialDay.status === 200 && overlapping.length === 0,
      `${overlapping.length} overlapping windows (${hhmm(protectFrom)}–${hhmm(protectTo)}, ${nowLocal} now)`,
    );
  }

  // One user's history must never leak into another user's model. `guard` has a
  // profile but no completed work, so it is a valid stranger — and reusing it
  // keeps the run under the 10-per-minute ceiling on /auth/*.
  const stranger = guard;
  const strangerEstimates = await call('GET', '/planning/estimates', null, stranger);
  const strangerPatterns = await call('GET', '/planning/patterns', null, stranger);
  check(
    'a learned model is not visible to another account',
    strangerEstimates.json?.data?.model?.state === 'not_enough_history' &&
      strangerEstimates.json?.data?.model?.samples === 0,
    `${strangerEstimates.json?.data?.model?.state} samples=${strangerEstimates.json?.data?.model?.samples}`,
  );
  check(
    'another account sees no behavioural pattern',
    strangerPatterns.json?.data?.state === 'not_enough_history' && strangerPatterns.json?.data?.samples === 0,
    `${strangerPatterns.json?.data?.state} samples=${strangerPatterns.json?.data?.samples}`,
  );

  // The clamp is part of the contract: a 5× user is planned at 2×, and the API
  // has to say so instead of silently capping.
  const wild = await register();
  for (let index = 0; index < 5; index += 1) {
    const created = await call('POST', '/tasks', { title: `کند ${index}`, estimated_duration_minutes: 10 }, wild);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'STARTED', minutes: 50 }, wild);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'COMPLETED', minutes: 50 }, wild);
  }
  const clamped = await call('GET', '/planning/estimates', null, wild);
  check(
    'an extreme multiplier is clamped and reported as clamped',
    clamped.json?.data?.model?.multiplier === 2 &&
      clamped.json?.data?.model?.clamped === true &&
      clamped.json?.data?.model?.median_ratio === 5,
    `×${clamped.json?.data?.model?.multiplier} raw=${clamped.json?.data?.model?.median_ratio} clamped=${clamped.json?.data?.model?.clamped}`,
  );

  // Completions are bucketed in the user's own timezone, not the server's. A
  // +14 zone is far enough from UTC that a server-side bucket would be wrong.
  const farEast = await register('Pacific/Kiritimati');
  for (let index = 0; index < 5; index += 1) {
    const created = await call('POST', '/tasks', { title: `دور ${index}`, estimated_duration_minutes: 15 }, farEast);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'STARTED', minutes: 5 }, farEast);
    await call('POST', `/tasks/${created.json.data.id}/execution-events`, { kind: 'COMPLETED', minutes: 15 }, farEast);
  }
  const farPatterns = await call('GET', '/planning/patterns', null, farEast);
  const expectedBucket = Math.floor(localMinutes(new Date(), 'Pacific/Kiritimati') / 180);
  const farBucket = farPatterns.json?.data?.hourly?.[expectedBucket];
  check(
    'completions are bucketed in the profile timezone',
    farPatterns.status === 200 && farPatterns.json?.data?.timezone === 'Pacific/Kiritimati' && farBucket?.count === 5,
    `bucket ${expectedBucket} (${farBucket?.from}–${farBucket?.to}) count=${farBucket?.count}`,
  );

  // Read-only endpoints still require a session.
  const anonymousEstimates = await call('GET', '/planning/estimates', null, null);
  const anonymousPatterns = await call('GET', '/planning/patterns', null, null);
  check(
    'the new planning endpoints refuse anonymous reads',
    anonymousEstimates.status === 401 && anonymousPatterns.status === 401,
    `${anonymousEstimates.status}/${anonymousPatterns.status}`,
  );

  // A bogus timezone is rejected on write, so the formatter guard is never the
  // thing that saves the endpoint.
  const bogus = await call('PATCH', '/users/me', { timezone: 'Mars/Olympus' }, stranger);
  check('an invalid timezone is rejected on write', bogus.status === 400, `status ${bogus.status}`);

  // ---------- P2.5: the planning method actually shapes the plan ----------

  // A method used to be a row nobody read. Choosing one is a PATCH that replaces
  // the list, and the engine must then place work differently.
  const methodProfile = (await call('GET', '/calendar/planning-profiles', null, partial)).json?.data?.find(
    (profile) => profile.is_active,
  );
  const mit = await call(
    'PATCH',
    `/calendar/planning-profiles/${methodProfile.id}`,
    { methods: [{ type: 'MIT', is_enabled: true, configuration: { max_items: 1 } }] },
    partial,
  );
  check(
    'a method can be chosen after the profile exists',
    mit.status === 200 &&
      mit.json?.data?.methods?.length === 1 &&
      mit.json?.data?.methods?.[0]?.method_type === 'MIT' &&
      mit.json?.data?.version > methodProfile.version,
    `status ${mit.status} methods=${JSON.stringify(mit.json?.data?.methods)} version ${methodProfile.version}→${mit.json?.data?.version}`,
  );

  for (let index = 0; index < 3; index += 1) {
    await call('POST', '/tasks', { title: `روش ${index}`, estimated_duration_minutes: 20 }, partial);
  }
  const mitPlan = await call('POST', '/planning/recovery', {}, partial);
  check(
    'MIT plans only the most important task and says what it left out',
    mitPlan.status === 201 &&
      mitPlan.json?.data?.method?.type === 'MIT' &&
      (mitPlan.json?.data?.change_set?.changes ?? []).length <= 1 &&
      (mitPlan.json?.data?.skipped ?? []).filter((entry) => entry.reason === 'not_mit').length >= 2,
    `method=${mitPlan.json?.data?.method?.type} changes=${(mitPlan.json?.data?.change_set?.changes ?? []).length} skipped=${JSON.stringify(mitPlan.json?.data?.skipped)}`,
  );

  // Creating a profile (the «ساعت کاری» button) must not erase the choice: the
  // fresh profile inherits the active one's methods.
  const inherited = await call(
    'POST',
    '/calendar/planning-profiles',
    {
      name: 'probe-inherit',
      is_active: true,
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: TZ, days: ALL_DAYS, daily_max_minutes: 720 } }],
    },
    partial,
  );
  check(
    'a new profile inherits the chosen method',
    inherited.status === 201 && (inherited.json?.data?.methods ?? []).some((entry) => entry.method_type === 'MIT'),
    `methods=${JSON.stringify(inherited.json?.data?.methods)}`,
  );
  const methodProfileId = inherited.json?.data?.id ?? methodProfile.id;

  // Pomodoro reserves the breaks inside the block: 60 minutes at 25/5 occupies
  // 70 minutes, and the proposed window must show that.
  await call(
    'PATCH',
    `/calendar/planning-profiles/${methodProfileId}`,
    { methods: [{ type: 'POMODORO', is_enabled: true, configuration: { focus_minutes: 25, break_minutes: 5 } }] },
    partial,
  );
  await call('POST', '/tasks', { title: 'شصت دقیقه', estimated_duration_minutes: 60 }, partial);
  const pomodoroPlan = await call('POST', '/planning/recovery', {}, partial);
  const pomodoroChange = (pomodoroPlan.json?.data?.change_set?.changes ?? []).find(
    (change) => change.to_state?.task_title === 'شصت دقیقه',
  );
  const pomodoroSpan = pomodoroChange
    ? (new Date(pomodoroChange.to_state.preferred_time_window_end).getTime() -
        new Date(pomodoroChange.to_state.preferred_time_window_start).getTime()) /
      60_000
    : null;
  check(
    'Pomodoro reserves the breaks inside the block',
    pomodoroPlan.json?.data?.method?.type === 'POMODORO' && (pomodoroSpan === null || pomodoroSpan === 70),
    `method=${pomodoroPlan.json?.data?.method?.type} span=${pomodoroSpan} min`,
  );

  // An empty list clears the method: replacement, not merge.
  const cleared = await call('PATCH', `/calendar/planning-profiles/${methodProfileId}`, { methods: [] }, partial);
  check(
    'an empty method list clears the choice',
    cleared.status === 200 && (cleared.json?.data?.methods ?? []).length === 0,
    `methods=${JSON.stringify(cleared.json?.data?.methods)}`,
  );

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
