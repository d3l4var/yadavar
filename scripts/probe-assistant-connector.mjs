#!/usr/bin/env node
/**
 * Assistant-connector probe (v0.39, #165) — the documented external flow, end to end.
 *
 * 12_IMPLEMENTATION/ASSISTANT_INTEGRATION.md promises: mint a service token with
 * capture.write, post a thought to /capture/quick, the token owner gets the item
 * (single line -> task, multi-line -> note), tokens without the scope or revoked
 * tokens are refused, the widget script is served, and webhook deliveries refuse
 * loopback destinations (SSRF guard). This probe checks exactly that against a
 * running API and cleans up its own rows.
 *
 *   BASE=http://127.0.0.1:3000 node scripts/probe-assistant-connector.mjs
 */

const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000') + '/api/v1';
const stamp = Date.now();
let passed = 0;
let failed = 0;

function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function call(method, path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function main() {
  // ---------- account ----------
  const email = `probe-assistant-${stamp}-${Math.floor(Math.random() * 1e4)}@yadavar.test`;
  const registered = await call('POST', '/auth/register', { email, password: 'ProbeAssistant12345!' });
  const jwt = registered.json?.data?.access_token;
  check('probe account registered', registered.status === 201 && typeof jwt === 'string');

  // ---------- service token ----------
  const minted = await call(
    'POST',
    '/integrations/tokens',
    { source_id: 'probe-assistant', name: 'Probe connector', scopes: ['capture.write'] },
    jwt,
  );
  const token = minted.json?.data?.token ?? '';
  const tokenId = minted.json?.data?.token_id;
  check('service token is minted with capture.write', minted.status === 201 && token.startsWith('ydv_sk_'), token.slice(0, 10));

  // ---------- single line -> task ----------
  const oneLine = `فکر تک‌خطی probe ${stamp}`;
  const asTask = await call('POST', '/capture/quick', { content: oneLine }, token);
  const taskId = asTask.json?.data?.entity_id;
  check('single-line capture lands as a TASK', asTask.status === 201 && asTask.json?.data?.entity_type === 'TASK', `${asTask.status}`);
  const task = await call('GET', `/tasks/${taskId}`, undefined, jwt);
  check('the token owner can read the captured task', task.status === 200 && String(task.json?.data?.title ?? '').includes(String(stamp)));

  // ---------- multi-line -> daily note ----------
  const multiLine = `خط اول probe ${stamp}\nخط دوم همان فکر`;
  const asNote = await call('POST', '/capture/quick', { content: multiLine }, token);
  const noteId = asNote.json?.data?.entity_id;
  check('multi-line capture lands as a NOTE', asNote.status === 201 && asNote.json?.data?.entity_type === 'NOTE', `${asNote.status}`);
  const note = await call('GET', `/notes/${noteId}`, undefined, jwt);
  check('the token owner can read the captured note', note.status === 200 && String(note.json?.data?.id) === String(noteId));

  // ---------- scope enforcement ----------
  const readOnly = await call(
    'POST',
    '/integrations/tokens',
    { source_id: 'probe-assistant-ro', name: 'Probe read-only', scopes: ['tasks.read'] },
    jwt,
  );
  const readOnlyToken = readOnly.json?.data?.token ?? '';
  const refused = await call('POST', '/capture/quick', { content: 'نباید ثبت شود' }, readOnlyToken);
  check(
    'a token without capture.write is refused with INSUFFICIENT_SCOPE',
    refused.status === 403 && refused.json?.error?.code === 'INSUFFICIENT_SCOPE',
    `${refused.status} ${refused.json?.error?.code}`,
  );

  // ---------- revoke ----------
  const revoked = await call('DELETE', `/integrations/tokens/${tokenId}`, undefined, jwt);
  check('the capture token can be revoked', revoked.status === 200);
  const afterRevoke = await call('POST', '/capture/quick', { content: 'بعد از ابطال' }, token);
  check('a revoked token stops working (401)', afterRevoke.status === 401, `${afterRevoke.status}`);

  // ---------- widget ----------
  const widget = await call('GET', '/widget/capture.js');
  check(
    'the widget script is served and points at the capture route',
    widget.status === 200 &&
      String(widget.headers.get('content-type')).includes('javascript') &&
      widget.text.includes('/capture/quick') &&
      widget.text.includes('data-token'),
    `${widget.status}`,
  );

  // ---------- webhook: loopback must be refused by the SSRF guard ----------
  const secret = 'probe-assistant-secret-0123456789';
  const hook = await call(
    'POST',
    '/integrations/webhooks',
    { url: 'https://127.0.0.1:9/yadavar-probe-hook', events: ['task.created'], secret },
    jwt,
  );
  const hookId = hook.json?.data?.id;
  check('a webhook subscription can be created', hook.status === 201 && Boolean(hookId));

  const tested = await call('POST', `/integrations/webhooks/${hookId}/test`, undefined, jwt);
  const delivery = tested.json?.data ?? {};
  // A refusal is a permanent failure of the URL but still counts as one failed
  // attempt, so the delivery row stays PENDING with the next retry scheduled.
  check(
    'a test delivery to a loopback URL is refused by the SSRF guard',
    (tested.status === 201 || tested.status === 200) &&
      (delivery.status === 'PENDING' || delivery.status === 'FAILED') &&
      /refused/i.test(String(delivery.error ?? '')),
    `${delivery.status} ${String(delivery.error ?? '').slice(0, 60)}`,
  );

  const removed = await call('DELETE', `/integrations/webhooks/${hookId}`, undefined, jwt);
  check('the webhook subscription can be deleted', removed.status === 200 && removed.json?.data?.deleted === true);

  console.log(`\n${passed + failed} checks, ${passed} passed, ${failed} failed`);
  console.log(failed === 0 ? 'CONNECTOR PROBE OK' : 'CONNECTOR PROBE FAILED');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('connector probe crashed:', error);
  process.exit(1);
});
