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
  // Empty: every served controller route is documented in openapi.yaml.
  // Add a route here only with a reason, and remove it when you document it.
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
  // A file can hold more than one @Controller (notes.controller.ts also hosts
  // AttachmentsController). Matching only the first base hid `DELETE /attachments/{id}`
  // from this check, so split the file per controller and scan each slice.
  const controllers = [...source.matchAll(/@Controller\((?:'([^']*)')?\)/g)].map((m) => ({
    name: m[1] ?? '',
    index: m.index ?? 0,
  }));
  controllers.forEach((controller, i) => {
    const end = i + 1 < controllers.length ? controllers[i + 1].index : source.length;
    const slice = source.slice(controller.index, end);
    for (const match of slice.matchAll(/@(Get|Post|Patch|Put|Delete|All)\((?:'([^']*)')?\)/g)) {
      // @All hosts a protocol gateway (CalDAV: PROPFIND/REPORT/PUT/…); OpenAPI
      // has no verbs for those, so it is documented separately as /caldav/{path}.
      if (match[1] === 'All') continue;
      const method = match[1].toLowerCase();
      const path = match[2] ?? '';
      const full = `/${[controller.name, path].filter(Boolean).join('/')}`.replace(/:(\w+)/g, '{$1}');
      routes.add(`${method} ${full}`);
    }
  });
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
// Documented but not served: protocol gateways (@All) live outside this walk.
const documentedOnly = [...documented].filter((route) => !routes.has(route));

console.log(`${routes.size} controller routes · ${documented.size} documented · ${undocumented.length} known gaps`);

for (const route of stale) console.log(`NOTE gap list mentions a route that no longer exists: ${route}`);
for (const route of documentedOnly) console.log(`NOTE documented but not a controller route: ${route}`);

if (unexpected.length) {
  for (const route of unexpected) console.log(`FAIL ${route} is served but not in openapi.yaml`);
  console.log(`\n${unexpected.length} undocumented route(s). Document them, or add them to KNOWN_GAPS with a reason.`);
  process.exit(1);
}
console.log('OPENAPI OK — no undocumented routes beyond the known gaps');
