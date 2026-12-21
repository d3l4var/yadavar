#!/usr/bin/env node
/**
 * Live proof that the integration surfaces (webhooks, OAuth 2.0) actually work
 * against a running API — not only in unit tests.
 *
 * These two features had zero rows in the production database, which makes it
 * impossible to tell "implemented and unused" from "implemented and broken".
 * This probe registers its own throwaway account, exercises the full lifecycle
 * (create → use → revoke → delete) and cleans up after itself.
 *
 *   BASE=http://127.0.0.1:3000 node scripts/probe-live-integrations.mjs
 */
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000') + '/api/v1';
const stamp = Date.now();
let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function register() {
  const email = `probe-int-${stamp}@yadavar.test`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await call('POST', '/auth/register', {
      email,
      password: 'ProbePass123!',
      display_name: 'Integration Probe',
      timezone: 'Asia/Tehran',
    });
    if (res.status === 201) return res.body?.data?.access_token;
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 61_000));
      continue;
    }
    throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  throw new Error('register failed after retry');
}

const token = await register();
check('probe account registered', typeof token === 'string' && token.length > 20);

// ---------------------------------------------------------------- webhooks
const events = await call('GET', '/integrations/webhooks/events', undefined, token);
const eventList = events.body?.data?.events ?? [];
check('webhook event catalogue is served', events.status === 200 && eventList.length >= 5, `${eventList.length} events`);

const secret = 'probe-signing-secret-0123456789';
const created = await call(
  'POST',
  '/integrations/webhooks',
  { url: 'https://example.com/yadavar-probe-hook', events: ['task.created'], secret },
  token,
);
const hook = created.body?.data;
check('a webhook subscription can be created', created.status === 201 && Boolean(hook?.id), `id=${hook?.id}`);
check('the signing secret is not echoed back', !JSON.stringify(created.body).includes(secret));

const list = await call('GET', '/integrations/webhooks', undefined, token);
check(
  'the subscription appears in the owner list',
  list.status === 200 && (list.body?.data ?? []).some((row) => row.id === hook?.id),
);

const removed = await call('DELETE', `/integrations/webhooks/${hook?.id}`, undefined, token);
check('the subscription can be deleted', removed.status === 200 && removed.body?.data?.deleted === true);

// ---------------------------------------------------------------- OAuth 2.0
const clientRes = await call(
  'POST',
  '/integrations/oauth/clients',
  {
    name: `Probe App ${stamp}`,
    redirect_uris: ['https://example.com/callback'],
    scopes: ['tasks.read'],
  },
  token,
);
const client = clientRes.body?.data;
check(
  'an OAuth client can be registered (secret shown once)',
  clientRes.status === 201 && Boolean(client?.client_id) && Boolean(client?.client_secret),
);

const authorize = await call(
  'POST',
  '/oauth/authorize',
  {
    client_id: client.client_id,
    redirect_uri: 'https://example.com/callback',
    scope: 'tasks.read',
    approve: true,
  },
  token,
);
const code = authorize.body?.data?.code;
check('authorization returns a code', authorize.status === 201 && Boolean(code));

const tokenRes = await call('POST', '/oauth/token', {
  grant_type: 'authorization_code',
  client_id: client.client_id,
  client_secret: client.client_secret,
  code,
  redirect_uri: 'https://example.com/callback',
});
const accessToken = tokenRes.body?.data?.access_token;
check('the code exchanges for an access token', tokenRes.status === 201 && Boolean(accessToken));

const read = await call('GET', '/tasks?limit=1', undefined, accessToken);
check('the OAuth token reads a route inside its scope', read.status === 200, `status=${read.status}`);

const write = await call('POST', '/tasks', { title: 'must be refused by scope' }, accessToken);
check(
  'the same token is refused a write outside its scope',
  write.status === 403 || write.body?.error?.code === 'INSUFFICIENT_SCOPE',
  `status=${write.status} code=${write.body?.error?.code}`,
);

const revoked = await call('POST', '/oauth/revoke', {
  client_id: client.client_id,
  client_secret: client.client_secret,
  token: accessToken,
});
check('the token can be revoked', revoked.status === 201 && revoked.body?.data?.revoked === true);

const afterRevoke = await call('GET', '/tasks?limit=1', undefined, accessToken);
check('a revoked token is refused', afterRevoke.status === 401, `status=${afterRevoke.status}`);

const deleteClient = await call('DELETE', `/integrations/oauth/clients/${client.id}`, undefined, token);
check('the client can be deleted (cascades tokens)', deleteClient.status === 200 && deleteClient.body?.data?.deleted === true);

const clientsAfter = await call('GET', '/integrations/oauth/clients', undefined, token);
check('the client list is empty again', clientsAfter.status === 200 && (clientsAfter.body?.data ?? []).length === 0);

console.log(`\n${passed + failed} checks, ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log('PROBE OK');
