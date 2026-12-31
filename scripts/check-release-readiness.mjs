#!/usr/bin/env node
/**
 * Release readiness — the Release Gate as a script instead of prose.
 *
 * The gate in 12_IMPLEMENTATION/README.md has four conditions (G1..G4). This
 * script checks the parts a machine can check without a human reviewer:
 *
 *   1. the version is one number everywhere (backend, frontend, CHANGELOG,
 *      release notes, README status line);
 *   2. the release notes file for that version exists;
 *   3. the migration ledger matches the migration directories (delegated to
 *      data-census.mjs --check, which reads the live database);
 *   4. G1 — no open P0 issue (the independent review items live in #57/#179).
 *
 * It never creates a tag or a release. Exit code 0 = ready, 1 = blocked, and
 * the reasons are printed one per line so CI can put them in a job summary.
 *
 *   node scripts/check-release-readiness.mjs [--require-gh] [--skip-db]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const requireGh = process.argv.includes('--require-gh');
const skipDb = process.argv.includes('--skip-db');

const problems = [];
const notes = [];

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const versionOf = (rel) => JSON.parse(read(rel)).version;

const backendVersion = versionOf('backend/package.json');
const frontendVersion = versionOf('frontend/package.json');
if (backendVersion !== frontendVersion) {
  problems.push(`version mismatch: backend ${backendVersion} != frontend ${frontendVersion}`);
}
const version = backendVersion;
notes.push(`version: ${version}`);

const changelog = read('CHANGELOG.md');
if (!changelog.includes(`## [${version}]`)) {
  problems.push(`CHANGELOG.md has no "## [${version}]" section`);
}

const notesFile = `12_IMPLEMENTATION/RELEASE_NOTES_${version}.md`;
if (!existsSync(join(ROOT, notesFile))) {
  problems.push(`${notesFile} is missing`);
} else {
  notes.push(`release notes: ${notesFile}`);
}

const readme = read('README.md');
if (!readme.includes(`v${version}`)) {
  problems.push(`README.md does not state v${version} in the status line`);
}

// G4 — the migration ledger must match the directories. data-census reads the
// live database, so it is skipped when asked (docs-only machines).
if (skipDb) {
  notes.push('migration ledger: skipped (--skip-db)');
} else {
  const census = spawnSync('node', [join(ROOT, 'scripts/data-census.mjs'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const lastLine = (census.stdout ?? '').trim().split('\n').filter(Boolean).pop() ?? '';
  if (census.status === 0) {
    notes.push(`migration ledger: ${lastLine || 'OK'}`);
  } else {
    problems.push(`migration ledger check failed: ${lastLine || census.stderr?.trim() || 'unknown error'}`);
  }
}

// G1 — no open P0. The independent review items live in #57 (technical
// reference) and #179 (umbrella); both are P0 and must be closed first.
let ghChecked = false;
try {
  const open = execFileSync('gh', ['issue', 'list', '--state', 'open', '--search', '[P0] in:title', '--json', 'number,title'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const issues = JSON.parse(open);
  ghChecked = true;
  notes.push(`open P0 issues: ${issues.length}`);
  for (const issue of issues) {
    problems.push(`G1: open P0 issue #${issue.number} — ${issue.title}`);
  }
} catch (error) {
  const message = `gh unavailable (${String(error.message ?? 'not installed').split('\n')[0]})`;
  if (requireGh) problems.push(`G1 check could not run: ${message}`);
  else notes.push(`G1 check skipped: ${message}`);
}

for (const line of notes) console.log(`  ${line}`);

if (problems.length) {
  console.log(`RELEASE READINESS BLOCKED — ${problems.length} problem(s)`);
  for (const line of problems) console.log(`  - ${line}`);
  process.exit(1);
}

console.log(`RELEASE READINESS OK — v${version}${ghChecked ? ' (no open P0)' : ''}`);
