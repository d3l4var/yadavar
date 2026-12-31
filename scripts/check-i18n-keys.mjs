#!/usr/bin/env node
/**
 * i18n contract check.
 *
 * Two things used to break silently:
 *   1. the API emitted a `message_key` that no locale defined, so the UI fell
 *      back to a generic sentence and nobody noticed (P2.3 disruption card);
 *   2. a key existed in fa but not in en/ar (or the reverse).
 *
 * A third check (added after 163 dead keys had accumulated across rounds) fails
 * on a key nothing references: not a literal in the frontend, not an API
 * message key, and not under an allowed dynamic prefix. The prefix allowlist is
 * explicit so a new `t(`prefix.${x}`)` must be registered, and a stale entry
 * fails too.
 *
 * This script fails on all of them. It reads the locale modules directly (Node strips
 * the types) and greps the backend for every `message_key: '…'` literal.
 *
 *   node scripts/check-i18n-keys.mjs
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '..');
const LOCALES = ['fa', 'en', 'ar'];

// Node 22.6–22.17 needs the flag to load a .ts module; 22.18+ and 23+ do not.
// Re-run ourselves once with it rather than requiring a specific minor version.
const stripTypesUnavailable = (error) => /ERR_UNKNOWN_FILE_EXTENSION|Unknown file extension/.test(String(error?.code ?? error?.message));

const flatten = (value, prefix = '', out = new Map()) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, value);
  }
  return out;
};

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.ts$/.test(entry) && !/\.spec\.ts$/.test(entry)) out.push(path);
  }
  return out;
};

/**
 * Additive namespaces live in their own modules and are merged in `i18n/index.ts`.
 * This check has to merge them the same way, or a namespace added after the first
 * release is never verified — which is exactly what happened to the P3 keys.
 */
const ADDITIVE = ['p3-keys', 'agent-keys'];

const load = async (lang) => {
  const module = await import(pathToFileURL(join(ROOT, 'frontend/src/i18n/locales', `${lang}.ts`)).href);
  const merged = { ...module.default };
  for (const name of ADDITIVE) {
    const additive = await import(pathToFileURL(join(ROOT, 'frontend/src/i18n/locales', `${name}.ts`)).href);
    const keys = additive[`${name.replace(/-keys$/, '')}Keys`];
    if (keys?.[lang]) Object.assign(merged, keys[lang]);
  }
  return flatten(merged);
};

const tables = {};
try {
  for (const lang of LOCALES) tables[lang] = await load(lang);
} catch (error) {
  if (!stripTypesUnavailable(error) || process.execArgv.includes('--experimental-strip-types')) throw error;
  try {
    execFileSync(process.execPath, ['--experimental-strip-types', import.meta.filename], { stdio: 'inherit' });
    process.exit(0);
  } catch (child) {
    process.exit(child.status ?? 1);
  }
}

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.log(`FAIL ${message}`);
};

// 1. Every locale carries the same keys.
const reference = tables.fa;
for (const lang of LOCALES) {
  if (lang === 'fa') continue;
  for (const key of reference.keys()) if (!tables[lang].has(key)) fail(`${lang} is missing "${key}"`);
  for (const key of tables[lang].keys()) if (!reference.has(key)) fail(`fa is missing "${key}" (present in ${lang})`);
}

// 2. Every key the API can send resolves in every locale.
const emitted = new Set();
for (const file of walk(join(ROOT, 'backend/src'))) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/message_key:\s*'([^']+)'/g)) emitted.add(match[1]);
}
for (const key of emitted) {
  for (const lang of LOCALES) if (!tables[lang].has(key)) fail(`${lang} has no translation for API key "${key}"`);
}

// 3. Placeholders must match across languages: a missing {{count}} renders
//    "undefined" in that language only.
const placeholders = (text) => new Set([...String(text).matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]));
for (const [key, faText] of reference) {
  const expected = placeholders(faText);
  for (const lang of LOCALES) {
    if (lang === 'fa') continue;
    const actual = placeholders(tables[lang].get(key));
    for (const name of expected) if (!actual.has(name)) fail(`${lang} "${key}" lost the {{${name}}} placeholder`);
    for (const name of actual) if (!expected.has(name)) fail(`${lang} "${key}" adds an unknown {{${name}}}`);
  }
}

// 4. No dead keys: every locale key is referenced in the frontend (a literal
//    string, or a dynamic prefix), emitted by the API, or covered by an
//    allowed dynamic prefix. The allowlist is explicit on purpose: a new
//    `t(`prefix.${x}`)` in the code must be added here, so a dynamic call
//    cannot silently mask a key nobody uses. A stale prefix fails too.
const DYNAMIC_PREFIXES = [
  'ai.modules.',
  'agent.modes.',
  'changeStatus.',
  'changeType.',
  'checkin.focusLevels.',
  'checkin.levels.',
  'decision.',
  'energy.',
  'entityType.',
  'entry.',
  'entryDetail.action.',
  'entryDetail.origin.',
  'eventStatus.',
  'events.types.',
  'family.',
  'feedbackReasons.',
  'insight.days.',
  'labels.profileFields.',
  'labels.profileOptions.',
  'learning.lessons.',
  'method.hint.',
  'method.type.',
  'nextAction.confidenceLevels.',
  'origin.',
  'priority.',
  'planning.impact.',
  'privacy.',
  'reasons.',
  'recovery.reason.',
  'recovery.severity.',
  'relations.type.',
  'seasons.',
  'settings.autonomyChanges.',
  'settings.autonomyLevels.',
  'settings.oauthClients.',
  'status.',
  'suggested.reasons.',
  'suggestedEventTypes.',
  'template.',
  'timeOfDay.',
  'trigger.',
  'weather.',
  'weekly.energyLevel.',
];

const walkFrontend = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry === 'locales') continue; // the tables themselves are not usages
      walkFrontend(path, out);
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.spec\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
};

const frontendSource = walkFrontend(join(ROOT, 'frontend/src'))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
// i18next accepts both `ns.key` and `ns:key`; the flattened tables use dots.
const normaliseKey = (raw) => raw.replace(':', '.');
const literalKeys = new Set(
  [...frontendSource.matchAll(/['"`]([a-zA-Z][\w.:-]*)['"`]/g)].map((match) => normaliseKey(match[1])),
);
const dynamicPrefixes = new Set();
for (const match of frontendSource.matchAll(/t\(\s*[`'"]([\w-]*(?:[.:][\w-]+)*[.:])\$\{/g)) {
  dynamicPrefixes.add(normaliseKey(match[1]));
}
for (const match of frontendSource.matchAll(/t\(\s*[`'"]([\w-]*(?:[.:][\w-]+)*[.:])['"]\s*\+/g)) {
  dynamicPrefixes.add(normaliseKey(match[1]));
}

for (const prefix of dynamicPrefixes) {
  if (!DYNAMIC_PREFIXES.includes(prefix)) {
    fail(`dynamic prefix "${prefix}" is not in DYNAMIC_PREFIXES — add it to the allowlist`);
  }
}
for (const prefix of DYNAMIC_PREFIXES) {
  if (![...reference.keys()].some((key) => key.startsWith(prefix))) {
    fail(`stale DYNAMIC_PREFIXES entry "${prefix}" matches no key`);
  }
}
for (const key of reference.keys()) {
  if (emitted.has(key) || literalKeys.has(key)) continue;
  if (DYNAMIC_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
  fail(`unused key "${key}"`);
}

const total = reference.size;
if (failures) {
  console.log(`\n${failures} i18n problem(s) across ${total} keys`);
  process.exit(1);
}
console.log(`I18N OK — ${total} keys × ${LOCALES.length} languages, ${emitted.size} API message keys resolved`);