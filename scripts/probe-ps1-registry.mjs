#!/usr/bin/env node
/**
 * PS1 model-registry probes — the properties the unit suite cannot prove because
 * they involve the real database and the real HTTP surface:
 *
 *   * the settings view reports the model the catalogue would pick;
 *   * an analysis writes an honest ledger row (capability, data class, cost 0);
 *   * a refusal never reaches the resolver, so it never touches the ledger;
 *   * a zero daily quota refuses with 429 before any model runs;
 *   * the ledger is scoped to its owner.
 *
 * Self-contained: registers its own account, creates its own notes, and removes
 * the entitlement rows it writes. Run inside the container (it needs psql):
 *
 *   BASE=http://127.0.0.1:3000 PGPASSWORD=… node scripts/probe-ps1-registry.mjs
 *
 * PGPASSWORD is read from the environment (the same credential the API uses);
 * it is never written to disk or printed.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const API = `${BASE}/api/v1`;
const PG = { host: '127.0.0.1', user: 'yadavar', db: process.env.PGDATABASE ?? 'yadavar' };

// PGPASSWORD from the environment, or the app password from backend/.env — the
// same credential the API uses; never printed.
function pgPassword() {
  if (process.env.PGPASSWORD) return process.env.PGPASSWORD;
  try {
    const env = readFileSync(new URL('../backend/.env', import.meta.url), 'utf8');
    const line = env.split('\n').find((row) => row.startsWith('DATABASE_URL='));
    const creds = line ? line.slice(line.indexOf('://') + 3).split('@')[0] : '';
    return creds.includes(':') ? creds.slice(creds.indexOf(':') + 1) : '';
  } catch {
    return '';
  }
}
const PGPASSWORD = pgPassword();

let failures = 0;
const record = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function req(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/** One SQL statement through psql (the API's own database). */
function sql(statement) {
  return execFileSync('psql', ['-q', '-tA', '-h', PG.host, '-U', PG.user, '-d', PG.db, '-c', statement], {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD },
  }).trim();
}

const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function register() {
  const email = `ps1-probe-${uniq()}@probe.test`;
  const res = await req('POST', '/auth/register', { body: { email, password: 'Passw0rd!123' } });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text.slice(0, 200)}`);
  return { email, token: res.json.data.access_token, id: res.json.data.user.id };
}

const invocationCount = (userId) =>
  Number(sql(`SELECT count(*) FROM ai_model_invocations WHERE user_id = '${userId}'`));

async function main() {
  const user = await register();

  // ---------- settings reports the catalogue's choice ----------
  {
    const r = await req('GET', '/ai/settings', { token: user.token });
    record('GET /ai/settings is 200', r.status === 200, `${r.status}`);
    record('consent defaults to off', r.json?.data?.enabled === false, String(r.json?.data?.enabled));
    record('settings reports the registry provider', r.json?.data?.provider === 'local-extractive', String(r.json?.data?.provider));
    record('settings reports the registry model', r.json?.data?.model === 'local-extractive-v1', String(r.json?.data?.model));
  }

  // ---------- refusal never reaches the resolver ----------
  {
    const note = await req('POST', '/notes', { token: user.token, body: { content: 'یادداشت برای آزمون دروازه.' } });
    const before = invocationCount(user.id);
    const r = await req('POST', `/notes/${note.json.data.id}/analyze`, { token: user.token, body: { analysis_type: 'SUMMARY' } });
    record('analyze without consent is 422', r.status === 422 && r.json?.error?.code === 'PRIVACY_VIOLATION', `${r.status}`);
    record('refusal reason is NO_CONSENT', r.json?.error?.details?.reason === 'NO_CONSENT', String(r.json?.error?.details?.reason));
    record('a refusal writes no ledger row', invocationCount(user.id) === before, `before=${before} after=${invocationCount(user.id)}`);
  }

  // ---------- a real invocation is accounted for ----------
  {
    await req('PATCH', '/ai/settings', { token: user.token, body: { enabled: true } });
    const note = await req('POST', '/notes', {
      token: user.token,
      body: { content: 'جلسه تیم پروژه فردا ساعت ده صبح باید برگزار شود و گزارش آماده شود.' },
    });
    const r = await req('POST', `/notes/${note.json.data.id}/analyze`, { token: user.token, body: { analysis_type: 'SUMMARY' } });
    record('analyze with consent is 201', r.status === 201, `${r.status}`);
    record('response names the provider', r.json?.data?.provider === 'local-extractive', String(r.json?.data?.provider));
    record('response names the model', r.json?.data?.model === 'local-extractive-v1', String(r.json?.data?.model));
    record('confidence is within [0,1]', r.json?.data?.confidence >= 0 && r.json?.data?.confidence <= 1, String(r.json?.data?.confidence));

    const row = sql(
      `SELECT capability || '|' || data_class || '|' || outcome || '|' || tokens_in || '|' || cost_usd
         FROM ai_model_invocations WHERE user_id = '${user.id}' ORDER BY created_at DESC LIMIT 1`,
    );
    const [capability, dataClass, outcome, tokensIn, cost] = row.split('|');
    record('ledger records the capability', capability === 'SUMMARY', capability);
    record('ledger records the data class', dataClass === 'PUBLIC', dataClass);
    record('ledger records the outcome', outcome === 'OK', outcome);
    record('ledger records tokens_in > 0', Number(tokensIn) > 0, tokensIn);
    record('a local call costs nothing', Number(cost) === 0, cost);
  }

  // ---------- quota refuses before any model runs ----------
  try {
    sql(`INSERT INTO ai_entitlements (user_id, plan_code, daily_call_quota_override) VALUES ('${user.id}', 'FREE', 0)`);
    const note = await req('POST', '/notes', { token: user.token, body: { content: 'یادداشت سهمیه.' } });
    const before = invocationCount(user.id);
    const r = await req('POST', `/notes/${note.json.data.id}/analyze`, { token: user.token, body: { analysis_type: 'SUMMARY' } });
    record('zero daily quota is 429', r.status === 429 && r.json?.error?.code === 'AI_QUOTA_EXHAUSTED', `${r.status}`);
    record('a quota refusal writes no ledger row', invocationCount(user.id) === before, `before=${before}`);
  } finally {
    sql(`DELETE FROM ai_entitlements WHERE user_id = '${user.id}'`);
  }

  // ---------- the ledger is owner-scoped ----------
  {
    const other = await register();
    const mine = invocationCount(user.id);
    const theirs = invocationCount(other.id);
    record('a new account starts with an empty ledger', theirs === 0, String(theirs));
    record('the probe account kept its rows', mine > 0, String(mine));
  }

  console.log(`\n${failures === 0 ? 'PROBES OK' : 'PROBES FAILED'} (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
