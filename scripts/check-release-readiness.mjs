#!/usr/bin/env node
/**
 * Release readiness — machine-checkable release gate.
 *
 * Checks version/notes consistency, the migration ledger (unless --skip-db),
 * and G1's two canonical issues (#57 technical reference, #179 umbrella).
 * A missing GitHub CLI/authentication is a failure when --require-gh is used.
 * This script never creates a tag or release.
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

if (!read('CHANGELOG.md').includes(`## [${version}]`)) {
  problems.push(`CHANGELOG.md has no "## [${version}]" section`);
}
const notesFile = `12_IMPLEMENTATION/RELEASE_NOTES_${version}.md`;
if (!existsSync(join(ROOT, notesFile))) problems.push(`${notesFile} is missing`);
else notes.push(`release notes: ${notesFile}`);
if (!read('README.md').includes(`v${version}`)) {
  problems.push(`README.md does not state v${version} in the status line`);
}

if (skipDb) {
  notes.push('migration ledger: skipped (--skip-db)');
} else {
  const census = spawnSync('node', [join(ROOT, 'scripts/data-census.mjs'), '--check'], {
    cwd: ROOT, encoding: 'utf8',
  });
  const lastLine = (census.stdout ?? '').trim().split('\\n').filter(Boolean).pop() ?? '';
  if (census.status === 0) notes.push(`migration ledger: ${lastLine || 'OK'}`);
  else problems.push(`migration ledger check failed: ${lastLine || census.stderr?.trim() || 'unknown error'}`);
}

// G1 is fail-closed: #57 and #179 are checked directly. A closed umbrella
// cannot conceal an open technical issue (or vice versa).
let ghChecked = false;
try {
  for (const number of [57, 179]) {
    const raw = execFileSync('gh', ['issue', 'view', String(number), '--json', 'state,title'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    const issue = JSON.parse(raw);
    if (issue.state !== 'CLOSED') {
      problems.push(`G1: canonical issue #${number} is ${issue.state} — ${issue.title}`);
    } else {
      notes.push(`G1: issue #${number} closed`);
    }
  }
  const open = execFileSync('gh', ['issue', 'list', '--state', 'open', '--search', '[P0] in:title', '--json', 'number,title'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const issues = JSON.parse(open);
  notes.push(`open P0 issues: ${issues.length}`);
  for (const issue of issues) problems.push(`open P0 issue #${issue.number} — ${issue.title}`);
  ghChecked = true;
} catch (error) {
  const message = `gh unavailable or issue check failed (${String(error.message ?? 'unknown error').split('\\n')[0]})`;
  if (requireGh) problems.push(`G1 check could not run: ${message}`);
  else notes.push(`G1 check skipped: ${message}`);
}

for (const line of notes) console.log(`  ${line}`);
if (problems.length) {
  console.log(`RELEASE READINESS BLOCKED — ${problems.length} problem(s)`);
  for (const line of problems) console.log(`  - ${line}`);
  process.exit(1);
}
console.log(`RELEASE READINESS OK — v${version}${ghChecked ? ' (G1 checked)' : ''}`);
