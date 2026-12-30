/**
 * P2.1 integration probes — real HTTP against a running API.
 *
 * Covers what unit tests cannot: ownership across users, idempotent feedback
 * under concurrency, snapshot persistence and the live (time-dependent) score.
 *
 * Run inside the container: node scripts/probe-ranking.mjs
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
    /* non-JSON body */
  }
  return { status: res.status, json, text };
};

const register = async (label) => {
  const email = `probe-rank-${label}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const res = await call('POST', '/auth/register', {
    email,
    password: 'Probe12345!',
    display_name: `Probe ${label}`,
    timezone: 'Asia/Tehran',
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return { token: res.json.data.access_token, email, userId: res.json.data.user.id };
};

const createTask = async (token, over = {}) => {
  const res = await call('POST', '/tasks', { title: `probe ${Math.random().toString(36).slice(2, 8)}`, ...over }, token);
  if (res.status !== 201) throw new Error(`task create failed: ${res.status} ${res.text}`);
  return res.json.data;
};

async function main() {
  const a = await register('a');
  const b = await register('b');

  // ---------------------------------------------------------- check-in
  const before = await call('GET', '/checkins/today', null, a.token);
  check('check-in is requested before any exists', before.json?.data?.prompt?.should_ask === true);

  const first = await call('POST', '/checkins', { energy: 'HIGH', focus: 'DEEP', minutes_available: 90 }, a.token);
  check('check-in is accepted', first.status === 201, `status ${first.status}`);

  const second = await call('POST', '/checkins', { energy: 'LOW' }, a.token);
  check(
    're-posting the same day upserts instead of duplicating',
    second.status === 201 && second.json.data.id === first.json.data.id,
    `same id: ${second.json?.data?.id === first.json?.data?.id}`,
  );
  check('the upsert keeps the new energy', second.json?.data?.energy === 'LOW');

  const after = await call('GET', '/checkins/today', null, a.token);
  check('the prompt stops once a check-in exists', after.json?.data?.prompt?.should_ask === false);

  // ---------------------------------------------------------- ranking
  const ready = await createTask(a.token, { title: 'probe ready', user_priority: 'HIGH' });
  const blocked = await createTask(a.token, { title: 'probe blocked' });
  await call('PATCH', `/tasks/${blocked.id}`, { status: 'BLOCKED' }, a.token);
  const done = await createTask(a.token, { title: 'probe done' });
  // Completing goes through the lifecycle route: PATCH refuses COMPLETED (a
  // field edit must not finish a task — see task-lifecycle.ts).
  const completed = await call('POST', `/tasks/${done.id}/complete`, {}, a.token);
  check('a task can be completed through its route', completed.status === 201, `status ${completed.status}`);

  const ranked = await call('GET', '/tasks/next-actions?limit=10', null, a.token);
  const ids = (ranked.json?.data?.next_actions ?? []).map((item) => item.id);
  check('next-actions responds', ranked.status === 200, `status ${ranked.status}`);
  check('a ready task is ranked', ids.includes(ready.id));
  check('a completed task is excluded', !ids.includes(done.id));
  check(
    'a blocked task is separated, not offered as ready',
    !ids.includes(blocked.id) && (ranked.json?.data?.blocked ?? []).some((item) => item.task_id === blocked.id),
  );

  const top = (ranked.json?.data?.next_actions ?? []).find((item) => item.id === ready.id);
  check('every item carries a score and a confidence', typeof top?.score === 'number' && typeof top?.confidence === 'number');
  check('every item carries its components', !!top?.components?.p && !!top?.components?.c);
  check('every item explains itself with reasons', Array.isArray(top?.reasons) && top.reasons.length > 0, (top?.reasons ?? []).join(','));
  check('legacy fields are still present', !!top?.title && 'system_ranking' in top && 'execution_readiness' in top);
  check(
    'capacity is labelled as an assumption without working hours',
    ranked.json?.data?.capacity?.source === 'DEFAULT_ASSUMPTION' && ranked.json.data.capacity.time_minutes === 480,
  );
  check('energy comes from the check-in', ranked.json?.data?.energy?.source === 'CHECKIN' && ranked.json.data.energy.minutes === 120);

  // ---------------------------------------------------------- snapshot
  const noSnapshot = await call('GET', '/tasks/next-actions', null, a.token);
  check('no snapshot is written unless requested', noSnapshot.json?.data?.snapshot_id === undefined);

  const withSnapshot = await call('GET', '/tasks/next-actions?snapshot=true', null, a.token);
  const snapshotId = withSnapshot.json?.data?.snapshot_id;
  check('a snapshot is written when requested', typeof snapshotId === 'string', snapshotId ?? 'none');

  const snapshot = await call('GET', `/ranking/snapshots/${snapshotId}`, null, a.token);
  const snap = snapshot.json?.data;
  check('the snapshot can be read back', snapshot.status === 200);
  check('the snapshot records the weights version', snap?.weights_version === 1);
  check('the snapshot records the engine version', snap?.engine_version === 'p2.1.0');
  check('the snapshot stores the context used', snap?.context?.capacity?.source === 'DEFAULT_ASSUMPTION');
  check(
    'the snapshot stores per-item components and reasons',
    Array.isArray(snap?.items) && !!snap.items[0]?.components && Array.isArray(snap.items[0]?.reasons),
  );
  check('the snapshot stores the weights it used', snap?.context?.weights?.p === 0.25 && snap?.context?.weights?.c === 0.15);
  check('the snapshot stores the tie-break rule', snap?.context?.tie_break === 'score_desc,due_asc_null_last,created_asc,id_asc');
  check('the snapshot stores the clock it used', typeof snap?.context?.now === 'string' && snap.context.now.endsWith('Z'));
  check('the snapshot stores the user timezone', snap?.context?.timezone === 'Asia/Tehran', snap?.context?.timezone);
  check(
    'the snapshot stores the tie-break inputs per item',
    'due_at' in (snap?.items?.[0] ?? {}) && typeof snap?.items?.[0]?.created_at === 'string',
  );
  const recomputed = (snap?.items ?? []).every(
    (item) => Math.abs(['p', 'd', 'i', 'e', 'h', 'c'].reduce((total, key) => total + item.components[key].value * item.components[key].weight, 0) - item.score) < 0.002,
  );
  check('every stored score recomputes from its own components', recomputed);
  check('another user cannot read the snapshot', (await call('GET', `/ranking/snapshots/${snapshotId}`, null, b.token)).status === 404);

  // ---------------------------------------------------------- feedback
  const key = crypto.randomUUID();
  const accept = await call('POST', '/ranking/feedback', { snapshot_id: snapshotId, task_id: ready.id, action: 'ACCEPT', idempotency_key: key }, a.token);
  check('feedback is recorded', accept.status === 201, `status ${accept.status}`);

  const replay = await call('POST', '/ranking/feedback', { snapshot_id: snapshotId, task_id: ready.id, action: 'ACCEPT', idempotency_key: key }, a.token);
  check(
    'a replayed request returns the same record',
    replay.status < 300 && replay.json?.data?.id === accept.json?.data?.id,
    `status ${replay.status}`,
  );
  check('the replay is flagged', replay.json?.data?.replayed === true);

  const conflict = await call('POST', '/ranking/feedback', { snapshot_id: snapshotId, task_id: ready.id, action: 'REJECT', idempotency_key: key }, a.token);
  check('the same key with a different body is a conflict', conflict.status === 409 && conflict.json?.error?.message === 'IDEMPOTENCY_KEY_REUSED', `status ${conflict.status}`);

  const foreign = await call('POST', '/ranking/feedback', { snapshot_id: snapshotId, task_id: ready.id, action: 'ACCEPT', idempotency_key: crypto.randomUUID() }, b.token);
  check('another user cannot post feedback on this snapshot', foreign.status === 404, `status ${foreign.status}`);

  const notInSnapshot = await call(
    'POST',
    '/ranking/feedback',
    { snapshot_id: snapshotId, task_id: blocked.id, action: 'ACCEPT', idempotency_key: crypto.randomUUID() },
    a.token,
  );
  check('a task outside the snapshot is rejected', notInSnapshot.status === 400, `status ${notInSnapshot.status}`);

  // concurrency: five identical requests, one record
  const raceKey = crypto.randomUUID();
  const race = await Promise.all(
    Array.from({ length: 5 }, () =>
      call('POST', '/ranking/feedback', { snapshot_id: snapshotId, task_id: ready.id, action: 'SNOOZE', idempotency_key: raceKey }, a.token),
    ),
  );
  const raceIds = new Set(race.map((res) => res.json?.data?.id).filter(Boolean));
  check('five concurrent identical requests produce one record', raceIds.size === 1, `${raceIds.size} distinct id(s)`);
  check('none of the concurrent requests failed', race.every((res) => res.status < 300), race.map((r) => r.status).join(','));

  // ---------------------------------------------------------- execution events
  const started = await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'STARTED' }, a.token);
  check('an execution attempt is recorded', started.status === 201, `status ${started.status}`);

  await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'ABANDONED' }, a.token);
  await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'STARTED' }, a.token);
  await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'COMPLETED', minutes: 25 }, a.token);

  const events = await call('GET', `/tasks/${ready.id}/execution-events`, null, a.token);
  const summary = events.json?.data?.summary;
  check('attempts are summarised without calling them failures', summary?.started === 2 && summary?.completed === 1 && summary?.abandoned === 1, JSON.stringify(summary));

  const afterComplete = await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'STARTED' }, a.token);
  check('a completed task cannot be started again', afterComplete.status === 400, `status ${afterComplete.status}`);

  // ---------------------------------------------------------- attempt lifecycle
  const lifecycle = await createTask(a.token, { title: 'probe lifecycle' });
  await call('POST', `/tasks/${lifecycle.id}/execution-events`, { kind: 'STARTED' }, a.token);
  await call('POST', `/tasks/${lifecycle.id}/execution-events`, { kind: 'PAUSED' }, a.token);
  await call('POST', `/tasks/${lifecycle.id}/execution-events`, { kind: 'RESUMED' }, a.token);
  await call('POST', `/tasks/${lifecycle.id}/execution-events`, { kind: 'COMPLETED', minutes: 15 }, a.token);

  const lifeEvents = await call('GET', `/tasks/${lifecycle.id}/execution-events`, null, a.token);
  const life = lifeEvents.json?.data?.summary;
  check(
    'pause/resume stays one attempt',
    life?.started === 1 && life?.completed === 1 && life?.abandoned === 0,
    JSON.stringify(life),
  );

  const foreignEvent = await call('POST', `/tasks/${ready.id}/execution-events`, { kind: 'STARTED' }, b.token);
  check('another user cannot record an attempt on this task', foreignEvent.status === 404, `status ${foreignEvent.status}`);

  // ---------------------------------------------------------- weights
  const badWeights = await call('PATCH', '/ranking/weights', { p: 0.5, d: 0.5, i: 0.5, e: 0.5, h: 0.5, c: 0.5 }, a.token);
  check('a non-operator cannot change product weights', badWeights.status === 403, `status ${badWeights.status}`);

  const weights = await call('GET', '/ranking/weights', null, a.token);
  check('the active weights are readable', weights.json?.data?.active?.version === 1);

  console.log(`\n${pass + fail} probes, ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((error) => {
  console.error('probe crashed:', error.message);
  process.exit(1);
});
