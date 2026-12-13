#!/usr/bin/env node
/**
 * i18n contract check.
 *
 * Two things used to break silently:
 *   1. the API emitted a `message_key` that no locale defined, so the UI fell
 *      back to a generic sentence and nobody noticed (P2.3 disruption card);
 *   2. a key existed in fa but not in en/ar (or the reverse).
 *
 * This script fails on both. It reads the locale modules directly (Node strips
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

const total = reference.size;
if (failures) {
  console.log(`\n${failures} i18n problem(s) across ${total} keys`);
  process.exit(1);
}
console.log(`I18N OK — ${total} keys × ${LOCALES.length} languages, ${emitted.size} API message keys resolved`);