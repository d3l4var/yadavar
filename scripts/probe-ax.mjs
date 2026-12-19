#!/usr/bin/env node
/**
 * AX (ADR-A01) probes — the HTTP surface of /agent/plans, /agent/react and
 * /agent/converse-consent. The unit specs cover the pure pieces and no e2e
 * test touched these routes, so consent gating, owner scoping, execution
 * (read + write with input), undo and the conversation limit are verified
 * here against a live API.
 *
 * Plans are seeded straight into agent_plans with psql because plan
 * generation depends on an external provider (which may be slow or off);
 * the probe is about the lifecycle, not the model. It reads DATABASE_URL
 * from backend/.env, so run it inside the container:
 *   BASE=http://127.0.0.1:3000 node scripts/probe-ax.mjs
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;

let failures = 0;
let checks = 0;

function record(name, ok, detail = '') {
  checks++;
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
const reasonOf = (r) => r.json?.error?.details?.reason ?? r.json?.error?.code ?? '';

async function register(prefix) {
  const email = `${prefix}-${uniq()}@probe.test`;
  const res = await req('POST', '/auth/register', { body: { email, password: 'Passw0rd!123' } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text.slice(0, 200)}`);
  return { email, token: res.json.data.access_token, id: res.json.data.user.id };
}

// --- direct DB seeding (lifecycle probes do not depend on the provider) -----

function dbTarget() {
  // In CI the connection string comes from the job env; locally the probe
  // still reads backend/.env so it runs inside the container unchanged.
  let raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    const env = readFileSync(new URL('../backend/.env', import.meta.url), 'utf8');
    const line = env.split('\n').find((l) => l.startsWith('DATABASE_URL='));
    if (!line) throw new Error('DATABASE_URL not found in backend/.env');
    raw = line.slice('DATABASE_URL='.length).replace(/^["']|["']$/g, '');
  }
  raw = raw.split('?')[0];
  const url = new URL(raw);
  return { dbname: raw, password: decodeURIComponent(url.password) };
}

function sql(query) {
  const { dbname, password } = dbTarget();
  return execFileSync('psql', ['-v', 'ON_ERROR_STOP=1', '-tAc', query, dbname], {
    env: { ...process.env, PGPASSWORD: password },
    encoding: 'utf8',
  }).trim();
}

function seedPlan({ userId, conversationId, steps, status = 'PENDING', expires = "now() + interval '30 minutes'" }) {
  const id = randomUUID();
  const plan = JSON.stringify({ steps }).replace(/'/g, "''");
  sql(
    `INSERT INTO agent_plans (id, user_id, conversation_id, intent, message_digest, plan, status, expires_at)
     VALUES ('${id}', '${userId}', '${conversationId}', 'MULTI_STEP_PLAN', repeat('a', 64), '${plan}'::jsonb, '${status}', ${expires})`,
  );
  return id;
}

async function main() {
  const alice = await register('ax-alice');
  const bob = await register('ax-bob');

  // ---------- consent gate ----------
  {
    const unauth = await req('GET', '/agent/converse-consent');
    record('consent endpoint requires auth', unauth.status === 401, `${unauth.status}`);

    const initial = await req('GET', '/agent/converse-consent', { token: alice.token });
    record('converse consent defaults to off', initial.status === 200 && initial.json?.data?.enabled === false, `${initial.status}`);

    const noConsentPlan = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'برای فردا برنامه بچین' } });
    record(
      'plan creation without converse consent is 403 AGENT_CONVERSE_CONSENT_REQUIRED',
      noConsentPlan.status === 403 && reasonOf(noConsentPlan) === 'AGENT_CONVERSE_CONSENT_REQUIRED',
      `${noConsentPlan.status} ${reasonOf(noConsentPlan)}`,
    );

    const noConsentReact = await req('POST', '/agent/react', { token: alice.token, body: { message: 'چی کار کنم امروز؟' } });
    record(
      'react without converse consent is 403 AGENT_CONVERSE_CONSENT_REQUIRED',
      noConsentReact.status === 403 && reasonOf(noConsentReact) === 'AGENT_CONVERSE_CONSENT_REQUIRED',
      `${noConsentReact.status} ${reasonOf(noConsentReact)}`,
    );

    const set = await req('POST', '/agent/converse-consent', { token: alice.token, body: { enabled: true } });
    record('converse consent can be enabled', (set.status === 200 || set.status === 201) && set.json?.data?.enabled === true, `${set.status}`);

    const after = await req('GET', '/agent/converse-consent', { token: alice.token });
    record('enabled consent is reported back', after.status === 200 && after.json?.data?.enabled === true, `${after.status}`);

    const bobStatus = await req('GET', '/agent/converse-consent', { token: bob.token });
    record('consent is per-user (bob still off)', bobStatus.status === 200 && bobStatus.json?.data?.enabled === false, `${bobStatus.status}`);
  }

  // ---------- input validation ----------
  {
    const short = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'x' } });
    record('plan message shorter than 2 chars is 400', short.status === 400, `${short.status}`);

    const long = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'x'.repeat(501) } });
    record('plan message longer than 500 chars is 400', long.status === 400, `${long.status}`);

    const badConv = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'برنامه', conversation_id: 'not-a-uuid' } });
    record('invalid conversation_id is 400', badConv.status === 400, `${badConv.status}`);

    const badEntity = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'برنامه', context: { last_entity: { type: 'task' } } } });
    record('malformed last_entity is 400', badEntity.status === 400, `${badEntity.status}`);

    const badLimit = await req('GET', '/agent/plans?limit=999', { token: alice.token });
    record('list limit above 50 is 400', badLimit.status === 400, `${badLimit.status}`);

    const badStatus = await req('GET', '/agent/plans?status=BOGUS', { token: alice.token });
    record('unknown list status is 400', badStatus.status === 400, `${badStatus.status}`);

    const badId = await req('GET', '/agent/plans/not-a-uuid', { token: alice.token });
    record('malformed plan id is 400 (not 500)', badId.status === 400, `${badId.status}`);

    const missing = await req('GET', `/agent/plans/${randomUUID()}`, { token: alice.token });
    record('unknown plan id is 404', missing.status === 404, `${missing.status}`);
  }

  // ---------- plan generation response shape (provider may fall back) ----------
  {
    const ai = await req('PATCH', '/ai/settings', { token: alice.token, body: { enabled: true } });
    record('AI consent can be enabled for the provider', ai.status === 200, `${ai.status}`);

    const created = await req('POST', '/agent/plans', {
      token: alice.token,
      body: { message: 'سه تا کار فردا رو ببین و برای هرکدوم یه بلوک دو ساعته بساز' },
    });
    const data = created.json?.data;
    record(
      'plan creation answers with the documented shape',
      (created.status === 200 || created.status === 201) &&
        typeof data?.conversation_id === 'string' &&
        typeof data?.answer === 'string' &&
        ['llm', 'template'].includes(data?.answer_engine),
      `${created.status} engine=${data?.answer_engine} intent=${data?.intent}`,
    );
    record(
      'template fallback carries no stored plan (fail-closed)',
      data?.answer_engine === 'llm' || (data?.plan_id === null && data?.plan === null),
      `plan_id=${data?.plan_id}`,
    );
  }

  // ---------- seeded plan: read + write execution with input ----------
  const title = `پروب AX ${uniq()}`;
  let planId;
  let undoToken;
  {
    const conv = randomUUID();
    planId = seedPlan({
      userId: alice.id,
      conversationId: conv,
      steps: [
        { tool: 'tasks.list', input_shape: {}, why: 'list tasks', kind: 'read', needs_data: true },
        { tool: 'tasks.create', input_shape: { title: 'string' }, input: { title }, why: 'create task', kind: 'write', needs_data: true },
      ],
    });

    const fetched = await req('GET', `/agent/plans/${planId}`, { token: alice.token });
    record(
      'seeded plan is readable by its owner',
      fetched.status === 200 && fetched.json?.data?.id === planId && fetched.json?.data?.status === 'PENDING',
      `${fetched.status} status=${fetched.json?.data?.status}`,
    );

    const listed = await req('GET', '/agent/plans?limit=50', { token: alice.token });
    record(
      'plan appears in the owner list',
      listed.status === 200 && Array.isArray(listed.json?.data) && listed.json.data.some((p) => p.id === planId),
      `${listed.status}`,
    );

    // ---------- cross-user isolation ----------
    const bobGet = await req('GET', `/agent/plans/${planId}`, { token: bob.token });
    record('another user reading the plan gets 404', bobGet.status === 404, `${bobGet.status}`);

    const bobApprove = await req('POST', `/agent/plans/${planId}/approve`, { token: bob.token, body: {} });
    record('another user approving the plan gets 404', bobApprove.status === 404, `${bobApprove.status}`);

    const bobReject = await req('POST', `/agent/plans/${planId}/reject`, { token: bob.token });
    record('another user rejecting the plan gets 404', bobReject.status === 404, `${bobReject.status}`);

    const bobUndo = await req('POST', `/agent/plans/${planId}/undo`, { token: bob.token, body: { undo_token: randomUUID() } });
    record('another user undoing the plan gets 404 (not 500)', bobUndo.status === 404, `${bobUndo.status}`);

    const bobList = await req('GET', '/agent/plans?limit=50', { token: bob.token });
    record(
      'another user list never includes the plan',
      bobList.status === 200 && Array.isArray(bobList.json?.data) && !bobList.json.data.some((p) => p.id === planId),
      `${bobList.status}`,
    );

    // ---------- approve validation ----------
    const badApprove = await req('POST', `/agent/plans/${planId}/approve`, { token: alice.token, body: { step_indices: 'nope' } });
    record('approve with malformed step_indices is 400', badApprove.status === 400, `${badApprove.status}`);

    const emptyApprove = await req('POST', `/agent/plans/${planId}/approve`, { token: alice.token, body: { step_indices: [] } });
    record('approve with empty step_indices is 400', emptyApprove.status === 400, `${emptyApprove.status}`);

    const outOfRange = await req('POST', `/agent/plans/${planId}/approve`, { token: alice.token, body: { step_indices: [9] } });
    record('approve with out-of-range step index is 400', outOfRange.status === 400, `${outOfRange.status}`);

    // ---------- approve executes read + write, with the step input ----------
    const approved = await req('POST', `/agent/plans/${planId}/approve`, { token: alice.token, body: {} });
    const exec = approved.json?.data;
    record(
      'approve executes the plan and returns its steps',
      (approved.status === 200 || approved.status === 201) && Array.isArray(exec?.steps) && exec.steps.length === 2,
      `${approved.status} status=${exec?.status}`,
    );
    record(
      'read step succeeds',
      exec?.steps?.[0]?.status === 'OK',
      `step0=${exec?.steps?.[0]?.status} ${exec?.steps?.[0]?.error ?? ''}`,
    );
    record(
      'write step succeeds with the concrete input (not an empty object)',
      exec?.steps?.[1]?.status === 'OK',
      `step1=${exec?.steps?.[1]?.status} ${exec?.steps?.[1]?.error ?? ''}`,
    );
    record('plan is COMPLETED when every step succeeded', exec?.status === 'COMPLETED', `${exec?.status}`);

    undoToken = exec?.undo_token ?? null;
    record('approve returns an undo_token when a write succeeded', typeof undoToken === 'string' && /^[0-9a-f-]{36}$/.test(undoToken), `${undoToken}`);

    const tasks = await req('GET', '/tasks?limit=100', { token: alice.token });
    record(
      'the created task actually exists',
      tasks.status === 200 && Array.isArray(tasks.json?.data) && tasks.json.data.some((t) => t.title === title),
      `${tasks.status}`,
    );

    const again = await req('POST', `/agent/plans/${planId}/approve`, { token: alice.token, body: {} });
    record('approving a completed plan is 409', again.status === 409, `${again.status}`);

    // ---------- undo ----------
    const badUndoToken = await req('POST', `/agent/plans/${planId}/undo`, { token: alice.token, body: { undo_token: 'not-a-uuid' } });
    record('undo with malformed token is 400', badUndoToken.status === 400, `${badUndoToken.status}`);

    const wrongUndoToken = await req('POST', `/agent/plans/${planId}/undo`, { token: alice.token, body: { undo_token: randomUUID() } });
    record('undo with the wrong token is 400', wrongUndoToken.status === 400, `${wrongUndoToken.status}`);

    const undone = await req('POST', `/agent/plans/${planId}/undo`, { token: alice.token, body: { undo_token: undoToken } });
    record(
      'undo reverses the write step and reports UNDONE',
      (undone.status === 200 || undone.status === 201) && undone.json?.data?.status === 'UNDONE' && undone.json?.data?.undo_steps?.[0]?.status === 'OK',
      `${undone.status} status=${undone.json?.data?.status} steps=${JSON.stringify(undone.json?.data?.undo_steps)}`,
    );

    const afterUndo = await req('GET', '/tasks?limit=100', { token: alice.token });
    record(
      'the created task is gone after undo',
      afterUndo.status === 200 && Array.isArray(afterUndo.json?.data) && !afterUndo.json.data.some((t) => t.title === title),
      `${afterUndo.status}`,
    );

    const replay = await req('POST', `/agent/plans/${planId}/undo`, { token: alice.token, body: { undo_token: undoToken } });
    record('undo token is single-use (replay is 409)', replay.status === 409, `${replay.status}`);
  }

  // ---------- reject + expired ----------
  {
    const conv = randomUUID();
    const rejectId = seedPlan({
      userId: alice.id,
      conversationId: conv,
      steps: [{ tool: 'tasks.list', input_shape: {}, why: 'list', kind: 'read', needs_data: true }],
    });

    const rejected = await req('POST', `/agent/plans/${rejectId}/reject`, { token: alice.token });
    record(
      'owner can reject a pending plan',
      (rejected.status === 200 || rejected.status === 201) && rejected.json?.data?.status === 'REJECTED',
      `${rejected.status} status=${rejected.json?.data?.status}`,
    );

    const approveAfterReject = await req('POST', `/agent/plans/${rejectId}/approve`, { token: alice.token, body: {} });
    record('approving a rejected plan is 409', approveAfterReject.status === 409, `${approveAfterReject.status}`);

    const expiredId = seedPlan({
      userId: alice.id,
      conversationId: randomUUID(),
      steps: [{ tool: 'tasks.list', input_shape: {}, why: 'list', kind: 'read', needs_data: true }],
      expires: "now() - interval '1 hour'",
    });
    const expiredApprove = await req('POST', `/agent/plans/${expiredId}/approve`, { token: alice.token, body: {} });
    record(
      'approving an expired plan is 409 with status EXPIRED',
      expiredApprove.status === 409 && expiredApprove.json?.error?.details?.status === 'EXPIRED',
      `${expiredApprove.status} ${JSON.stringify(expiredApprove.json?.error?.details)}`,
    );
    const expiredReject = await req('POST', `/agent/plans/${expiredId}/reject`, { token: alice.token });
    record(
      'rejecting an expired plan is 409 with status EXPIRED',
      expiredReject.status === 409 && expiredReject.json?.error?.details?.status === 'EXPIRED',
      `${expiredReject.status} ${JSON.stringify(expiredReject.json?.error?.details)}`,
    );
  }

  // ---------- conversation limit (max 5 plans per conversation) ----------
  {
    const conv = randomUUID();
    for (let i = 0; i < 5; i++) {
      seedPlan({
        userId: alice.id,
        conversationId: conv,
        steps: [{ tool: 'tasks.list', input_shape: {}, why: 'list', kind: 'read', needs_data: true }],
      });
    }
    const sixth = await req('POST', '/agent/plans', {
      token: alice.token,
      body: { message: 'برنامه ششم برای فردا', conversation_id: conv },
    });
    record(
      'sixth plan in one conversation is 409 CONVERSATION_FULL',
      sixth.status === 409 && reasonOf(sixth) === 'CONVERSATION_FULL',
      `${sixth.status} ${reasonOf(sixth)}`,
    );
  }

  // ---------- ReAct loop ----------
  {
    const react = await req('POST', '/agent/react', { token: alice.token, body: { message: 'اگر وظیفه‌ای هست، بگو' } });
    const data = react.json?.data;
    record(
      'react answers with iterations, final_answer and tool_calls',
      (react.status === 200 || react.status === 201) &&
        typeof data?.final_answer === 'string' &&
        Array.isArray(data?.iterations) &&
        typeof data?.tool_calls === 'number',
      `${react.status} ${Object.keys(data ?? {}).join(',')}`,
    );

    const bobReact = await req('POST', '/agent/react', { token: bob.token, body: { message: 'چی کار کنم امروز؟' } });
    record('react for a user without consent is 403', bobReact.status === 403, `${bobReact.status}`);

    const shortReact = await req('POST', '/agent/react', { token: alice.token, body: { message: 'x' } });
    record('react message shorter than 2 chars is 400', shortReact.status === 400, `${shortReact.status}`);
  }

  // ---------- disabling consent closes the door again ----------
  {
    const off = await req('POST', '/agent/converse-consent', { token: alice.token, body: { enabled: false } });
    record('converse consent can be disabled', (off.status === 200 || off.status === 201) && off.json?.data?.enabled === false, `${off.status}`);

    const blocked = await req('POST', '/agent/plans', { token: alice.token, body: { message: 'برنامه جدید' } });
    record('plan creation after disabling consent is 403 again', blocked.status === 403, `${blocked.status}`);
  }

  console.log(`\n${checks} probes, ${checks - failures} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log('PROBES OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
