/**
 * P2.3 integration probes — disruption detection and recovery proposals over
 * real HTTP.
 *
 * Run inside the container: node scripts/probe-recovery.mjs
 */
const BASE = process.env.API_BASE ?? 'http://127.0.0.1:3000/api/v1';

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

const register = async () => {
  const email = `probe-rec-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const res = await call('POST', '/auth/register', {
    email,
    password: 'Probe12345!',
    display_name: 'Probe Recovery',
    timezone: 'Asia/Tehran',
  });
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
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days: ALL_DAYS, daily_max_minutes: 720 } }],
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
      rules: [{ rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days: ALL_DAYS, daily_max_minutes: 720 } }],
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
        { rule_type: 'WORKING_HOURS', rule_value: { timezone: 'Asia/Tehran', days: ALL_DAYS, daily_max_minutes: 720 } },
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

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
