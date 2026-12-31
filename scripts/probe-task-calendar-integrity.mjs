#!/usr/bin/env node
/**
 * Task ↔ calendar-block integrity probes over the live HTTP surface (issue #234).
 *
 * The e2e suite proves the transactional invariants against the database; these
 * probes prove the same contract through the public API and across tenants:
 * deleting a task reconciles its owned block, a shared block survives, attach /
 * detach are idempotent and never cross the user boundary, and a deleted block
 * returns every referencing task to READY.
 *
 * Self-contained: registers its own accounts, creates its own calendar and
 * blocks, and deletes what it created.
 *
 * Usage: BASE=http://127.0.0.1:3000 node scripts/probe-task-calendar-integrity.mjs
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;

let failures = 0;
let total = 0;

function record(name, ok, detail = '') {
  total++;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function req(method, path, { body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function register(prefix) {
  const email = `${prefix}-${uniq()}@probe.test`;
  const res = await req('POST', '/auth/register', { body: { email, password: 'Passw0rd!123' } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text.slice(0, 200)}`);
  const token = res.json.data.access_token;
  const cals = await req('GET', '/calendar/calendars', { token });
  let calendarId = Array.isArray(cals.json?.data) ? cals.json.data[0]?.id : null;
  if (!calendarId) {
    const cal = await req('POST', '/calendar/calendars', {
      token,
      body: { name: `تقویم پروب ${uniq()}`, timezone: 'Asia/Tehran' },
    });
    calendarId = cal.json?.data?.id;
  }
  return { email, token, id: res.json.data.user.id, calendarId };
}

const slotFor = (calendarId, offsetHours) => {
  const start = new Date(Date.now() + offsetHours * 3_600_000);
  return {
    calendar_id: calendarId,
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
  };
};

async function main() {
  const alice = await register('integrity-alice');
  const bob = await register('integrity-bob');

  const createTask = async (user, title) => {
    const res = await req('POST', '/tasks', { token: user.token, body: { title } });
    if (res.status !== 201) throw new Error(`create task failed: ${res.status} ${res.text.slice(0, 200)}`);
    return res.json.data.id;
  };
  const scheduleTask = async (user, taskId, offsetHours) => {
    const res = await req('POST', `/tasks/${taskId}/schedule`, {
      token: user.token,
      body: slotFor(user.calendarId, offsetHours),
    });
    if (res.status !== 201) throw new Error(`schedule failed: ${res.status} ${res.text.slice(0, 200)}`);
    return res.json.data.calendar_entry.id;
  };
  const createBlock = async (user, title, offsetHours) => {
    const start = new Date(Date.now() + offsetHours * 3_600_000);
    const res = await req('POST', '/calendar/entries', {
      token: user.token,
      body: {
        calendar_id: user.calendarId,
        entry_type: 'FLEXIBLE_ACTIVITY',
        title,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 30 * 60_000).toISOString(),
      },
    });
    if (res.status !== 201) throw new Error(`create block failed: ${res.status} ${res.text.slice(0, 200)}`);
    return res.json.data.id;
  };
  const taskStatus = async (user, taskId) => {
    const res = await req('GET', `/tasks/${taskId}`, { token: user.token });
    return { status: res.status, task: res.json?.data ?? null };
  };
  const entryExists = async (user, entryId) => {
    const res = await req('GET', `/calendar/entries/${entryId}`, { token: user.token });
    return res.status === 200;
  };

  // 1. Deleting a scheduled task removes its owned block and records DELETE history.
  {
    const taskId = await createTask(alice, `حذف تسک زمان‌بندی‌شده ${uniq()}`);
    const entryId = await scheduleTask(alice, taskId, 1);
    const del = await req('DELETE', `/tasks/${taskId}`, { token: alice.token });
    const entryAlive = await entryExists(alice, entryId);
    const taskAfter = await taskStatus(alice, taskId);
    // The DELETE schedule_history row is asserted at the database level in
    // backend/test/task-schedule-atomicity.e2e-spec.ts: the history endpoint
    // only serves a live entry, so it cannot be read after the block is gone.
    record(
      'deleting a scheduled task removes its owned block and the task',
      del.status === 200 && !entryAlive && taskAfter.status === 404,
      `delete=${del.status} entryAlive=${entryAlive} task=${taskAfter.status}`,
    );
  }

  // 2. Bulk delete removes every owned block and reports the real affected count.
  {
    const first = await createTask(alice, `حذف گروهی ۱ ${uniq()}`);
    const second = await createTask(alice, `حذف گروهی ۲ ${uniq()}`);
    const firstEntry = await scheduleTask(alice, first, 2);
    const secondEntry = await scheduleTask(alice, second, 3);
    const bulk = await req('POST', '/tasks/bulk', {
      token: alice.token,
      body: { action: 'delete', ids: [first, second] },
    });
    const affected = bulk.json?.data?.affected;
    const bothGone = !(await entryExists(alice, firstEntry)) && !(await entryExists(alice, secondEntry));
    record(
      'bulk delete removes both owned blocks and reports affected=2',
      bulk.status === 201 && affected === 2 && bothGone,
      `status=${bulk.status} affected=${affected} blocksGone=${bothGone}`,
    );
  }

  // 3. Deleting a task that merely references another task's owned block keeps the block.
  {
    const ownerId = await createTask(alice, `مالک بلوک مشترک ${uniq()}`);
    const entryId = await scheduleTask(alice, ownerId, 4);
    const survivorId = await createTask(alice, `ارجاع‌دهنده ${uniq()}`);
    const attach = await req('POST', `/calendar/entries/${entryId}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: survivorId },
    });
    const del = await req('DELETE', `/tasks/${survivorId}`, { token: alice.token });
    const owner = await taskStatus(alice, ownerId);
    record(
      'deleting a referencing task keeps the owner block and the owner task',
      attach.status === 201 && del.status === 200
        && (await entryExists(alice, entryId)) && owner.status === 200 && owner.task?.status === 'SCHEDULED',
      `attach=${attach.status} delete=${del.status} entryAlive=${await entryExists(alice, entryId)} ownerStatus=${owner.task?.status}`,
    );

    // 4. Deleting the owner while another task still references the block keeps it shared.
    const sharedId = await createTask(alice, `عضو بلوک مشترک ${uniq()}`);
    const sharedAttach = await req('POST', `/calendar/entries/${entryId}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: sharedId },
    });
    const ownerDel = await req('DELETE', `/tasks/${ownerId}`, { token: alice.token });
    const member = await taskStatus(alice, sharedId);
    const aliveAfterOwnerDelete = await entryExists(alice, entryId);
    // The block is no longer owned: deleting the member must NOT delete it.
    const memberDel = await req('DELETE', `/tasks/${sharedId}`, { token: alice.token });
    const aliveAfterMemberDelete = await entryExists(alice, entryId);
    record(
      'owner deletion keeps a shared block; later member deletion keeps it too',
      sharedAttach.status === 201 && ownerDel.status === 200 && aliveAfterOwnerDelete
        && member.status === 200 && memberDel.status === 200 && aliveAfterMemberDelete,
      `ownerDel=${ownerDel.status} alive=${aliveAfterOwnerDelete} member=${member.status} aliveAfterMember=${aliveAfterMemberDelete}`,
    );
  }

  // 5. Moving a task to another block turns the former owned block into a regular block.
  {
    const taskId = await createTask(alice, `انتقال بین بلوک‌ها ${uniq()}`);
    const oldEntry = await scheduleTask(alice, taskId, 5);
    const targetEntry = await createBlock(alice, `بلوک مقصد ${uniq()}`, 6);
    const attach = await req('POST', `/calendar/entries/${targetEntry}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: taskId },
    });
    const del = await req('DELETE', `/tasks/${taskId}`, { token: alice.token });
    const oldAlive = await entryExists(alice, oldEntry);
    const targetAlive = await entryExists(alice, targetEntry);
    // Attaching to an existing block never transfers ownership: the former
    // owned block becomes regular and the target is a shared block, so neither
    // is deleted with the task.
    record(
      'moving a task detaches ownership: both blocks survive task deletion',
      attach.status === 201 && del.status === 200 && oldAlive && targetAlive,
      `attach=${attach.status} oldAlive=${oldAlive} targetAlive=${targetAlive}`,
    );
  }

  // 6. Attach and detach are idempotent and detach returns the task to READY.
  {
    const taskId = await createTask(alice, `attach/detach تکراری ${uniq()}`);
    const entryId = await scheduleTask(alice, taskId, 7);
    const second = await req('POST', `/calendar/entries/${entryId}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: taskId },
    });
    const detach1 = await req('DELETE', `/calendar/entries/${entryId}/attach?entity_type=TASK&entity_id=${taskId}`, { token: alice.token });
    const detach2 = await req('DELETE', `/calendar/entries/${entryId}/attach?entity_type=TASK&entity_id=${taskId}`, { token: alice.token });
    const after = await taskStatus(alice, taskId);
    // After detach the block is no longer task-owned, so deleting the task keeps it.
    const del = await req('DELETE', `/tasks/${taskId}`, { token: alice.token });
    const blockAlive = await entryExists(alice, entryId);
    record(
      'attach/detach are idempotent and detach returns the task to READY',
      second.status === 201 && detach1.status === 200 && detach2.status === 200
        && after.task?.status === 'READY' && del.status === 200 && blockAlive,
      `attach2=${second.status} detach1=${detach1.status} detach2=${detach2.status} status=${after.task?.status} blockAlive=${blockAlive}`,
    );
  }

  // 7. Deleting a shared block returns every referencing task to READY.
  {
    const first = await createTask(alice, `بلوک مشترک ۱ ${uniq()}`);
    const second = await createTask(alice, `بلوک مشترک ۲ ${uniq()}`);
    const entryId = await scheduleTask(alice, first, 8);
    await req('POST', `/calendar/entries/${entryId}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: second },
    });
    const del = await req('DELETE', `/calendar/entries/${entryId}`, { token: alice.token });
    const firstAfter = await taskStatus(alice, first);
    const secondAfter = await taskStatus(alice, second);
    // The scheduled task returns to READY; the attached-only task never left
    // its own lifecycle status and must still exist.
    record(
      'deleting a block with two tasks returns the scheduled one to READY and keeps the other',
      del.status === 200 && firstAfter.task?.status === 'READY' && secondAfter.status === 200
        && secondAfter.task?.status !== 'SCHEDULED',
      `delete=${del.status} first=${firstAfter.task?.status} second=${secondAfter.task?.status}`,
    );
    await req('DELETE', `/tasks/${first}`, { token: alice.token });
    await req('DELETE', `/tasks/${second}`, { token: alice.token });
  }

  // 8. Cross-user: bob cannot attach to, detach from, or delete alice's resources.
  {
    const aliceTask = await createTask(alice, `مالک مرز ${uniq()}`);
    const aliceEntry = await scheduleTask(alice, aliceTask, 9);
    const bobTask = await createTask(bob, `بیگانه ${uniq()}`);

    const foreignAttach = await req('POST', `/calendar/entries/${aliceEntry}/attach`, {
      token: bob.token,
      body: { entity_type: 'TASK', entity_id: bobTask },
    });
    const foreignAttachEntry = await req('POST', `/calendar/entries/${aliceEntry}/attach`, {
      token: alice.token,
      body: { entity_type: 'TASK', entity_id: bobTask },
    });
    const foreignDetach = await req('DELETE', `/calendar/entries/${aliceEntry}/attach?entity_type=TASK&entity_id=${aliceTask}`, { token: bob.token });
    const foreignDelete = await req('DELETE', `/tasks/${aliceTask}`, { token: bob.token });
    const foreignBulk = await req('POST', '/tasks/bulk', {
      token: bob.token,
      body: { action: 'delete', ids: [bobTask, aliceTask] },
    });
    const aliceTaskAfter = await taskStatus(alice, aliceTask);
    const bobTaskAfter = await taskStatus(bob, bobTask);
    // Alice's block must still be intact and still own alice's task.
    const aliceBlockAlive = await entryExists(alice, aliceEntry);
    record(
      'cross-user attach/detach/delete/bulk are 404 or no-op and never touch the other tenant',
      foreignAttach.status === 404 && foreignAttachEntry.status === 404 && foreignDetach.status === 404
        && foreignDelete.status === 404 && foreignBulk.status === 201 && foreignBulk.json?.data?.affected === 1
        && aliceTaskAfter.status === 200 && aliceTaskAfter.task?.status === 'SCHEDULED'
        && bobTaskAfter.status === 404 && aliceBlockAlive,
      `attach=${foreignAttach.status} attachForeignTask=${foreignAttachEntry.status} detach=${foreignDetach.status} delete=${foreignDelete.status} bulkAffected=${foreignBulk.json?.data?.affected} aliceTask=${aliceTaskAfter.task?.status} bobTask=${bobTaskAfter.status} blockAlive=${aliceBlockAlive}`,
    );

    // Cleanup: alice deletes her task, which must remove her owned block.
    const cleanup = await req('DELETE', `/tasks/${aliceTask}`, { token: alice.token });
    record(
      'cleanup: alice deleting her own task removes her owned block',
      cleanup.status === 200 && !(await entryExists(alice, aliceEntry)),
      `delete=${cleanup.status}`,
    );
  }

  console.log(`\n${total} probes, ${total - failures} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log('TASK-CALENDAR INTEGRITY OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
