#!/usr/bin/env node
/**
 * Doc-number gate — the numbers the status tables state must equal the measured
 * ones (#60). The README status block drifted twice (v0.21.0 / 522 unit / 63
 * e2e / 81 Playwright while the repo was on v0.35.0 / 1176 / 162 / 126), so
 * every stated number is now compared against a measurement instead of trust.
 *
 * Measurements are read from what the caller already has:
 *   --unit-json <file>        jest --json output of the unit suite
 *   --e2e-json  <file>        jest --json output of the e2e suite
 *   --playwright-list <file>  `npx playwright test --list --reporter=json`
 *   DATABASE_URL / backend/.env → data-census --json (tables, enums, migrations)
 * A measurement that is not supplied is skipped with a note, not failed.
 *
 * Usage: node scripts/check-docs-numbers.mjs [--unit-json f] [--e2e-json f] [--playwright-list f]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const fa = (n) => String(n).replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
const en = (s) => s.replace(/[۰-۹]/g, (c) => String(FA_DIGITS.indexOf(c)));

const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const impl = readFileSync(join(ROOT, '12_IMPLEMENTATION/README.md'), 'utf8');

const failures = [];
const notes = [];

function check(label, stated, measured) {
  if (measured === null || measured === undefined) {
    notes.push(`skip ${label} — not measured here`);
    return;
  }
  if (String(stated) !== String(measured)) {
    failures.push(`${label}: docs say ${stated}, measured ${measured}`);
  } else {
    console.log(`ok   ${label} = ${measured}`);
  }
}

// --- version ---------------------------------------------------------------
const pkg = JSON.parse(readFileSync(join(ROOT, 'backend/package.json'), 'utf8'));
const versionMatch = readme.match(/نسخهٔ \*\*v([\d.]+)\*\*/);
check('README status version', versionMatch?.[1] ?? '(missing)', pkg.version);

// --- schema numbers (data-census) -----------------------------------------
let census = null;
try {
  const out = execFileSync(process.execPath, [join(ROOT, 'scripts/data-census.mjs'), '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  census = JSON.parse(out);
} catch (err) {
  notes.push('skip schema numbers — data-census could not run (no database?)');
}
const migrationDirs = readdirSync(join(ROOT, 'backend/prisma/migrations'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const latestMigration = migrationDirs[migrationDirs.length - 1];

if (census) {
  const implSchema = impl.match(/([۰-۹]+) جدول[^،]*، ([۰-۹]+) ENUM، ([۰-۹]+) مایگریشن از 0001_init تا ([0-9a-z_]+)/);
  if (!implSchema) failures.push('12_IMPLEMENTATION/README: schema sentence not found');
  else {
    check('12_IMPLEMENTATION tables', en(implSchema[1]), census.schema.tables);
    check('12_IMPLEMENTATION enums', en(implSchema[2]), census.schema.enums);
    check('12_IMPLEMENTATION migrations', en(implSchema[3]), migrationDirs.length);
    check('12_IMPLEMENTATION latest migration', implSchema[4], latestMigration);
  }
  const implCensus = impl.match(/([۰-۹]+) جدول · ([۰-۹]+) enum · ([۰-۹]+) migration/);
  if (implCensus) {
    check('12_IMPLEMENTATION census tables', en(implCensus[1]), census.schema.tables);
    check('12_IMPLEMENTATION census enums', en(implCensus[2]), census.schema.enums);
    check('12_IMPLEMENTATION census migrations', en(implCensus[3]), migrationDirs.length);
  }
}

// --- unit / e2e (jest json) -----------------------------------------------
const unitJson = arg('--unit-json');
const e2eJson = arg('--e2e-json');
let unit = null;
let e2e = null;
if (unitJson && existsSync(unitJson)) {
  const j = JSON.parse(readFileSync(unitJson, 'utf8'));
  unit = { tests: j.numTotalTests, suites: j.numTotalTestSuites };
}
if (e2eJson && existsSync(e2eJson)) {
  const j = JSON.parse(readFileSync(e2eJson, 'utf8'));
  e2e = { tests: j.numTotalTests, suites: j.numTotalTestSuites };
}
const quality = readme.match(/آزمون‌ها: ([۰-۹]+) unit، ([۰-۹]+) e2e[^،]*، ([۰-۹]+) Playwright/);
if (!quality) failures.push('README: quality sentence not found');
else {
  check('README unit', en(quality[1]), unit?.tests);
  check('README e2e', en(quality[2]), e2e?.tests);
}
const cmdUnit = readme.match(/# ([۰-۹]+) تست واحد/);
check('README quality-commands unit', cmdUnit ? en(cmdUnit[1]) : '(missing)', unit?.tests);
const cmdE2e = readme.match(/# ([۰-۹]+) تست یکپارچه/);
check('README quality-commands e2e', cmdE2e ? en(cmdE2e[1]) : '(missing)', e2e?.tests);

// --- playwright ------------------------------------------------------------
const pwList = arg('--playwright-list');
let pw = null;
if (pwList && existsSync(pwList)) {
  const j = JSON.parse(readFileSync(pwList, 'utf8'));
  let tests = 0;
  const walk = (s) => {
    for (const sp of s.specs ?? []) tests += sp.tests.length;
    for (const c of s.suites ?? []) walk(c);
  };
  for (const s of j.suites ?? []) walk(s);
  pw = { tests, files: (j.suites ?? []).length };
}
if (quality) check('README playwright', en(quality[3]), pw?.tests);
const cmdPw = readme.match(/# ([۰-۹]+) سفر کاربری/);
check('README quality-commands playwright', cmdPw ? en(cmdPw[1]) : '(missing)', pw?.tests);
const implTests = impl.match(/([۰-۹]+) unit \(([۰-۹]+) suite\) \+ ([۰-۹]+) e2e[^+]*\+ ([۰-۹]+) Playwright \(([۰-۹]+) فایل\)/);
if (!implTests) failures.push('12_IMPLEMENTATION/README: test sentence not found');
else {
  check('12_IMPLEMENTATION unit', en(implTests[1]), unit?.tests);
  check('12_IMPLEMENTATION unit suites', en(implTests[2]), unit?.suites);
  check('12_IMPLEMENTATION e2e', en(implTests[3]), e2e?.tests);
  check('12_IMPLEMENTATION playwright', en(implTests[4]), pw?.tests);
  check('12_IMPLEMENTATION playwright files', en(implTests[5]), pw?.files);
}

for (const n of notes) console.log(`note ${n}`);
if (failures.length) {
  console.error(`\nDOC NUMBERS OUT OF SYNC — ${failures.length} mismatch(es):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('DOC NUMBERS OK');
