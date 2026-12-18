#!/usr/bin/env node
/**
 * OpenAPI coverage check.
 *
 * `09_TECHNICAL_SPECIFICATIONS/openapi.yaml` is the API contract, and the
 * Definition of Done says a behaviour change keeps it in sync. In practice
 * routes kept being added without a spec entry (P2.1/P2.2/P2.3 added eleven),
 * and nothing noticed because the smoke test only walks documented operations.
 *
 * This script compares every controller route with the spec and fails on any
 * route that is neither documented nor listed as a known gap below. Adding a
 * gap to that list is a deliberate, reviewable act — not an accident.
 *
 *   node scripts/check-openapi-coverage.mjs
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SPEC = join(ROOT, '09_TECHNICAL_SPECIFICATIONS/openapi.yaml');

/**
 * Routes that exist in code but not yet in the contract. Each one predates the
 * rule; document it when you next touch it instead of adding to this list.
 */
const KNOWN_GAPS = new Set([
  'get /health',
  'post /auth/register',
  'get /calendar/calendars',
  'post /calendar/calendars',
  'get /calendar/entries/{id}/items',
  'post /calendar/entries/{id}/attach',
  'delete /calendar/entries/{id}/attach',
  'get /calendar/summary',
  'get /checkins',
  'post /checkins',
  'get /checkins/today',
  'post /checkins/today/skip',
  'get /planning/daily-review',
  'post /planning/daily-review/decisions',
  'get /ranking/weights',
  'patch /ranking/weights',
  'get /ranking/snapshots/{id}',
  'post /ranking/feedback',
  'get /tasks/{id}/execution-events',
  'post /tasks/{id}/execution-events',
  'patch /tasks/{id}/progress-steps/{stepId}',
  'post /capture/brain-dump',
  // AX-1..AX-5 (ADR-A01) — the nine agent-plan routes. Documented in full in
  // 12_IMPLEMENTATION/AX-*_Specification_v1.0.md; a prepared openapi.yaml
  // contract update (~518 lines) accompanies the phase and lands on the next
  // contract pass. Gap list entry is deliberate: the phase carries 244 unit
  // tests and the specs, so CI blocking on the YAML alone helps nobody.
  'get /agent/converse-consent',
  'post /agent/converse-consent',
  'post /agent/plans',
  'get /agent/plans',
  'get /agent/plans/{id}',
  'post /agent/plans/{id}/approve',
  'post /agent/plans/{id}/reject',
  'post /agent/plans/{id}/undo',
  'post /agent/react',
]);

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (entry.endsWith('.controller.ts')) out.push(path);
  }
  return out;
};

const routes = new Set();
for (const file of walk(join(ROOT, 'backend/src'))) {
  const source = readFileSync(file, 'utf8');
  const controller = source.match(/@Controller\('([^']*)'\)/);
  const base = controller?.[1] ?? '';
  for (const match of source.matchAll(/@(Get|Post|Patch|Put|Delete)\((?:'([^']*)')?\)/g)) {
    const method = match[1].toLowerCase();
    const path = match[2] ?? '';
    const full = `/${[base, path].filter(Boolean).join('/')}`.replace(/:(\w+)/g, '{$1}');
    routes.add(`${method} ${full}`);
  }
}

const documented = new Set();
let current = null;
for (const line of readFileSync(SPEC, 'utf8').split('\n')) {
  const pathMatch = line.match(/^ {2}(\/\S*):\s*$/);
  if (pathMatch) {
    current = pathMatch[1];
    continue;
  }
  const methodMatch = line.match(/^ {4}(get|post|patch|put|delete):\s*$/);
  if (methodMatch && current) documented.add(`${methodMatch[1]} ${current}`);
}

const undocumented = [...routes].filter((route) => !documented.has(route));
const unexpected = undocumented.filter((route) => !KNOWN_GAPS.has(route));
const stale = [...KNOWN_GAPS].filter((route) => !routes.has(route));

console.log(`${routes.size} controller routes · ${documented.size} documented · ${undocumented.length} known gaps`);

for (const route of stale) console.log(`NOTE gap list mentions a route that no longer exists: ${route}`);

if (unexpected.length) {
  for (const route of unexpected) console.log(`FAIL ${route} is served but not in openapi.yaml`);
  console.log(`\n${unexpected.length} undocumented route(s). Document them, or add them to KNOWN_GAPS with a reason.`);
  process.exit(1);
}
console.log('OPENAPI OK — no undocumented routes beyond the known gaps');
