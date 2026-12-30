#!/usr/bin/env node
/**
 * Live probe for the background tick (A5 / issue #182).
 *
 * What only the running deployment can prove:
 *   * the tick refuses an unauthenticated or wrongly-tokenised call;
 *   * a held lock (another tick, or a run that died mid-sweep) makes that job
 *     skip while the other jobs still run, and the job runs again once the lock
 *     is gone — the crash-recovery contract;
 *   * the last run per job is persisted and readable through the status route;
 *   * the Prometheus surface carries the scheduler metrics and the timer unit
 *     that drives the tick is enabled;
 *   * running the same job twice does not double its effect (idempotency).
 *
 *   node scripts/probe-scheduler.mjs
 *
 * Reads SCHEDULER_TOKEN from backend/.env (or the environment) and uses
 * redis-cli for the lock drill. Read-only except for the lock key it sets and
 * clears itself.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.PROBE_BASE ?? 'http://127.0.0.1:3000';

function envValue(name) {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(join(ROOT, 'backend/.env'), 'utf8');
  const line = env.split('\n').find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).replace(/^["']|["']$/g, '') : '';
}

const TOKEN = envValue('SCHEDULER_TOKEN');
if (!TOKEN) {
  console.error('SCHEDULER_TOKEN is not configured — the tick is disabled');
  process.exit(2);
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(method, path, token) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: token ? { 'x-scheduler-token': token } : {},
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text };
}

const redis = (...args) => execFileSync('redis-cli', args, { encoding: 'utf8' }).trim();
const JOBS = ['retention', 'outbox', 'webhooks', 'proactive', 'scheduled', 'followups'];

async function main() {
  // ---- authentication -------------------------------------------------------
  const noToken = await call('POST', '/internal/scheduler/tick');
  check('a tick without a token is refused', noToken.status === 403 || noToken.status === 503, `status ${noToken.status}`);
  const wrongToken = await call('POST', '/internal/scheduler/tick', 'not-the-token');
  check('a tick with a wrong token is refused', wrongToken.status === 403, `status ${wrongToken.status}`);
  const statusNoToken = await call('GET', '/internal/scheduler/status');
  check('the status route needs the token too', statusNoToken.status === 403, `status ${statusNoToken.status}`);

  // ---- a normal tick --------------------------------------------------------
  const tick = await call('POST', '/internal/scheduler/tick', TOKEN);
  check('a tick with the token answers 200', tick.status === 200, `status ${tick.status}`);
  // Every response carries the standard envelope: { success, data }.
  const jobs = tick.json?.data?.jobs ?? {};
  check('the report covers every job', JOBS.every((job) => typeof jobs[job]?.ran === 'boolean'), Object.keys(jobs).join(','));
  check('no job reported an error', JOBS.every((job) => !jobs[job]?.error), JOBS.filter((job) => jobs[job]?.error).join(','));

  // ---- a held lock: skip that job, keep the rest ---------------------------
  // This is the crash-mid-sweep shape: a lock exists but nobody is running.
  redis('set', 'scheduler:tick:retention', 'probe-dead-run', 'PX', '4000');
  const whileLocked = await call('POST', '/internal/scheduler/tick', TOKEN);
  check('a held lock makes that job skip', whileLocked.json?.data?.jobs?.retention?.ran === false);
  check('the other jobs still run while one is locked', JOBS.filter((job) => job !== 'retention').every((job) => whileLocked.json?.data?.jobs?.[job]?.ran === true));

  const statusLocked = await call('GET', '/internal/scheduler/status', TOKEN);
  check('the status route shows the held lock', statusLocked.json?.data?.jobs?.retention?.locked === true);

  redis('del', 'scheduler:tick:retention');
  const afterUnlock = await call('POST', '/internal/scheduler/tick', TOKEN);
  check('the job runs again once the lock is gone', afterUnlock.json?.data?.jobs?.retention?.ran === true);

  // ---- the last run is persisted and readable ------------------------------
  const status = await call('GET', '/internal/scheduler/status', TOKEN);
  check('the status route answers 200', status.status === 200, `status ${status.status}`);
  check(
    'every job has a recorded last run with a timestamp',
    JOBS.every((job) => typeof status.json?.data?.jobs?.[job]?.last?.at === 'string'),
    JOBS.map((job) => `${job}:${status.json?.data?.jobs?.[job]?.last?.at ? 'ok' : 'none'}`).join(' '),
  );
  check('no lock is left behind after the tick', JOBS.every((job) => status.json?.data?.jobs?.[job]?.locked === false));

  // ---- idempotency: the same tick twice does not double the effect ---------
  const before = status.json?.data?.jobs?.proactive?.last?.result;
  const second = await call('POST', '/internal/scheduler/tick', TOKEN);
  const after = second.json?.data?.jobs?.proactive?.result;
  check(
    'a repeated proactive sweep emits nothing new',
    (after?.emitted ?? 0) === 0 || JSON.stringify(before) === JSON.stringify(after),
    `emitted ${after?.emitted ?? 'n/a'}`,
  );

  // ---- metrics surface ------------------------------------------------------
  const metrics = await fetch(`${BASE}/metrics`).then((res) => res.text());
  check('the scheduler run counter is exported', /yadavar_scheduler_job_runs_total\{[^}]*job="retention"[^}]*outcome="ran"/.test(metrics));
  check('the skipped outcome is exported', /yadavar_scheduler_job_runs_total\{[^}]*job="retention"[^}]*outcome="skipped"/.test(metrics));
  check('the last-success gauge is exported', /yadavar_scheduler_last_success_timestamp_seconds\{job="retention"\}/.test(metrics));
  check('the job duration histogram is exported', /yadavar_scheduler_job_duration_seconds_bucket\{[^}]*job="retention"/.test(metrics));
  check('the HTTP latency histogram is exported', /yadavar_http_request_duration_seconds_bucket\{/.test(metrics));

  // ---- the timer that drives the tick --------------------------------------
  try {
    const enabled = execFileSync('systemctl', ['is-enabled', 'yadavar-agent.timer'], { encoding: 'utf8' }).trim();
    check('the tick timer is enabled', enabled === 'enabled', enabled);
    const active = execFileSync('systemctl', ['is-active', 'yadavar-agent.timer'], { encoding: 'utf8' }).trim();
    check('the tick timer is active', active === 'active', active);
  } catch (error) {
    check('the tick timer is inspectable', false, error.message);
  }

  console.log(`\n${passed + failed} probes, ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
  console.log('SCHEDULER PROBES OK');
}

main().catch((error) => {
  console.error(`probe aborted: ${error.message}`);
  process.exit(2);
});
