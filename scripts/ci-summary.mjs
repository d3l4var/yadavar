#!/usr/bin/env node
/**
 * CI failure summary (#61) — name the failing tests and the flaky ones in the
 * job summary instead of making the next person read the whole log, and keep
 * flakes visible as flakes (Playwright retries once in CI, so a test that fails
 * then passes is reported as `flaky`, not silently as green).
 *
 * Inputs (all optional):
 *   --unit-json <file>    jest --json output
 *   --e2e-json  <file>    jest --json output
 *   --playwright <file>   playwright json reporter output
 *
 * Writes markdown to $GITHUB_STEP_SUMMARY when set, and always prints it.
 * Never fails: a summary step must not mask the real result.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const lines = [];
const failed = [];
const flaky = [];
const skipped = [];

function jest(label, file) {
  if (!file || !existsSync(file)) return;
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const total = j.numTotalTests;
  const passed = j.numPassedTests;
  lines.push(`- ${label}: ${passed}/${total} passed`);
  for (const suite of j.testResults ?? []) {
    for (const t of suite.assertionResults ?? []) {
      const name = `${suite.name.replace(/^.*\/(backend|test)\//, '')} › ${t.fullName}`;
      if (t.status === 'failed') failed.push(`${label}: ${name}`);
      else if (t.status === 'pending' || t.status === 'skipped') skipped.push(`${label}: ${name}`);
    }
  }
}

function walkPlaywright(suite, trail, out) {
  const path = [...trail, suite.title].filter(Boolean);
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      const name = `${path.join(' › ')} › ${spec.title}`;
      const statuses = (test.results ?? []).map((r) => r.status);
      if (test.status === 'unexpected' || statuses.includes('failed') || statuses.includes('timedOut')) {
        out.failed.push(name);
      } else if (test.status === 'flaky' || (statuses.includes('failed') && statuses.includes('passed'))) {
        out.flaky.push(name);
      } else if (test.status === 'skipped') {
        out.skipped.push(name);
      }
    }
  }
  for (const child of suite.suites ?? []) walkPlaywright(child, path, out);
}

const pwFile = arg('--playwright');
if (pwFile && existsSync(pwFile)) {
  const j = JSON.parse(readFileSync(pwFile, 'utf8'));
  const out = { failed: [], flaky: [], skipped: [] };
  for (const s of j.suites ?? []) walkPlaywright(s, [], out);
  failed.push(...out.failed.map((n) => `playwright: ${n}`));
  flaky.push(...out.flaky.map((n) => `playwright: ${n}`));
  skipped.push(...out.skipped.map((n) => `playwright: ${n}`));
  lines.push(
    `- playwright: ${j.stats?.expected ?? '?'} expected, ${j.stats?.unexpected ?? 0} failed, ${j.stats?.flaky ?? 0} flaky, ${j.stats?.skipped ?? 0} skipped`,
  );
}

jest('unit', arg('--unit-json'));
jest('e2e', arg('--e2e-json'));

const md = ['## CI test summary', '', ...lines];
if (failed.length) {
  md.push('', `### Failed (${failed.length})`, ...failed.map((n) => `- ✘ ${n}`));
}
if (flaky.length) {
  md.push('', `### Flaky — failed then passed on retry (${flaky.length})`, ...flaky.map((n) => `- ⚠ ${n}`));
}
if (skipped.length) {
  md.push('', `### Skipped (${skipped.length})`, ...skipped.map((n) => `- ○ ${n}`));
}
md.push('');

const text = md.join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}
