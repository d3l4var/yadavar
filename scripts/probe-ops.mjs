#!/usr/bin/env node
/**
 * Live probe for the operational signals (#182): dependency health, backup and
 * restore-drill freshness.
 *
 * The backup scripts run on the host and record their outcome in Redis; the API
 * turns those keys into Prometheus gauges at scrape time. This probe checks the
 * whole chain on the running deployment:
 *
 *   * PostgreSQL and Redis answer the scrape-time ping (dependency_up = 1);
 *   * a successful backup is recorded and is not stale (older than 26h = alert);
 *   * a restore drill succeeded and is not stale (older than 8 days = alert);
 *   * no failure was recorded after the last success (that is an open alert);
 *   * /health agrees with the metrics about db and cache.
 *
 *   node scripts/probe-ops.mjs
 */
const BASE = process.env.PROBE_BASE ?? 'http://127.0.0.1:3000';
const BACKUP_MAX_AGE_HOURS = Number(process.env.BACKUP_MAX_AGE_HOURS ?? 26);
const DRILL_MAX_AGE_DAYS = Number(process.env.DRILL_MAX_AGE_DAYS ?? 8);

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

/** Read a single-sample metric value: `name{labels} 12.5` → 12.5. */
function metricValue(text, pattern) {
  const match = text.match(pattern);
  return match ? Number(match[1]) : null;
}

async function main() {
  const metrics = await fetch(`${BASE}/metrics`).then((res) => res.text());
  const health = await fetch(`${BASE}/health`).then((res) => res.json());

  // ---- dependency health ----------------------------------------------------
  const pg = metricValue(metrics, /^yadavar_dependency_up\{name="postgres"\} (\d+)/m);
  const rd = metricValue(metrics, /^yadavar_dependency_up\{name="redis"\} (\d+)/m);
  check('postgres answers the scrape-time ping', pg === 1, `dependency_up=${pg}`);
  check('redis answers the scrape-time ping', rd === 1, `dependency_up=${rd}`);
  check('/health agrees on the database', health?.data?.db === 'ok', String(health?.data?.db));
  check('/health agrees on the cache', health?.data?.cache === 'ok', String(health?.data?.cache));

  // ---- backup freshness -----------------------------------------------------
  const now = Math.floor(Date.now() / 1000);
  const lastSuccess = metricValue(metrics, /^yadavar_backup_last_success_timestamp_seconds (\d+)/m);
  const lastFailure = metricValue(metrics, /^yadavar_backup_last_failure_timestamp_seconds (\d+)/m);
  check('a successful backup is recorded', typeof lastSuccess === 'number' && lastSuccess > 0, `ts=${lastSuccess}`);
  if (lastSuccess) {
    const ageHours = (now - lastSuccess) / 3600;
    check(`the last backup is fresher than ${BACKUP_MAX_AGE_HOURS}h`, ageHours <= BACKUP_MAX_AGE_HOURS, `${ageHours.toFixed(1)}h old`);
  }
  check(
    'no backup failure after the last success',
    !lastFailure || !lastSuccess || lastFailure <= lastSuccess,
    `failure=${lastFailure} success=${lastSuccess}`,
  );

  // ---- restore drill freshness ---------------------------------------------
  const drillOk = metricValue(metrics, /^yadavar_backup_last_drill_timestamp_seconds\{result="ok"\} (\d+)/m);
  const drillFailed = metricValue(metrics, /^yadavar_backup_last_drill_timestamp_seconds\{result="failed"\} (\d+)/m);
  check('a successful restore drill is recorded', typeof drillOk === 'number' && drillOk > 0, `ts=${drillOk}`);
  if (drillOk) {
    const ageDays = (now - drillOk) / 86400;
    check(`the last drill is fresher than ${DRILL_MAX_AGE_DAYS} days`, ageDays <= DRILL_MAX_AGE_DAYS, `${ageDays.toFixed(1)}d old`);
  }
  check(
    'no drill failure after the last success',
    !drillFailed || !drillOk || drillFailed <= drillOk,
    `failed=${drillFailed} ok=${drillOk}`,
  );

  console.log(`\n${passed + failed} probes, ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
  console.log('OPS PROBES OK');
}

main().catch((error) => {
  console.error(`probe aborted: ${error.message}`);
  process.exit(2);
});
