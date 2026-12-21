#!/usr/bin/env node
/**
 * Read-only data census.
 *
 * `users` and the task tables are inflated by e2e/probe accounts, so a raw
 * `count(*)` reads like adoption when it is test debris. This script separates
 * "real" rows from test-domain accounts, lists the tables that have zero rows
 * (implemented but never used in this instance), and reports the schema size
 * so the docs can quote measured numbers instead of stale ones.
 *
 *   node scripts/data-census.mjs            # inside the container
 *   node scripts/data-census.mjs --json
 *
 * Needs psql and backend/.env (DATABASE_URL). Read-only: SELECT only.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(join(ROOT, 'backend/.env'), 'utf8');
  const line = env.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  if (!line) throw new Error('DATABASE_URL not found in backend/.env');
  return line.slice('DATABASE_URL='.length).replace(/^["']|["']$/g, '');
}

// libpq rejects Prisma-only query params such as ?schema=public
const url = new URL(databaseUrl());
const connectionString = `${url.protocol}//${url.username}:${url.password}@${url.host}${url.pathname}`;
const env = { ...process.env, PGHOST: '', PGPASSWORD: url.password };

function query(sql) {
  const out = execFileSync('psql', [connectionString, '-At', '-F', '|', '-c', sql], {
    env,
    encoding: 'utf8',
  });
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

const tables = query(
  "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1",
);
const enums = query(
  "select count(*) from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype='e'",
)[0];

const keyTables = [
  'users',
  'tasks',
  'notes',
  'calendar_entries',
  'events',
  'change_sets',
  'change_set_items',
  'planning_profiles',
  'planning_rules',
  'planning_methods',
  'autonomy_policies',
  'labels',
  'entity_relations',
  'notifications',
  'agent_runs',
  'agent_proposals',
  'agent_tool_calls',
  'knowledge_entries',
  'knowledge_usage_log',
  'note_ai_analysis',
  'ai_audit_log',
  'ai_model_invocations',
  'ranking_snapshots',
  'task_execution_events',
  'daily_checkins',
  'service_tokens',
  'webhook_subscriptions',
  'webhook_deliveries',
  'oauth_clients',
  'oauth_tokens',
  'discovery_sources',
  'discovery_ingestion_logs',
  'suggested_events',
  'recurring_task_instances',
  'schedules',
  'ai_provider_health',
  'ai_entitlements',
  'audit_outbox',
];

const counts = {};
for (const table of keyTables) {
  if (!tables.includes(table)) continue;
  counts[table] = Number(query(`select count(*) from "${table}"`)[0]);
}

const domains = query(
  "select coalesce(split_part(email, '@', 2), '(none)'), count(*) from users group by 1 order by 2 desc",
).map((row) => {
  const [domain, count] = row.split('|');
  return { domain, count: Number(count) };
});

const testDomains = new Set(['yadavar.test', 'probe.test', 't.test']);
const testUsers = domains.filter((d) => testDomains.has(d.domain)).reduce((s, d) => s + d.count, 0);
const realUsers = (counts.users ?? 0) - testUsers;

const zeroRows = Object.entries(counts)
  .filter(([, count]) => count === 0)
  .map(([table]) => table);

const report = {
  generated_at: new Date().toISOString(),
  schema: {
    tables: tables.length,
    enums: Number(enums),
    migrations: query('select count(*) from schema_migrations')[0] ? Number(query('select count(*) from schema_migrations')[0]) : null,
  },
  users: {
    total: counts.users ?? 0,
    test_domain_accounts: testUsers,
    non_test_accounts: realUsers,
    by_domain: domains,
  },
  counts,
  zero_row_tables: zeroRows,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`census ${report.generated_at}`);
  console.log(`schema: ${report.schema.tables} tables · ${report.schema.enums} enums · ${report.schema.migrations} applied migrations`);
  console.log(
    `users: ${report.users.total} total · ${report.users.test_domain_accounts} test/probe (@yadavar.test/@probe.test) · ${report.users.non_test_accounts} other`,
  );
  console.log('top domains: ' + domains.slice(0, 4).map((d) => `${d.domain}=${d.count}`).join(' '));
  console.log('');
  console.log('key tables:');
  for (const [table, count] of Object.entries(counts)) console.log(String(count).padStart(8), table);
  console.log('');
  console.log(`zero-row tables (${zeroRows.length}): ${zeroRows.join(', ') || '—'}`);
}
