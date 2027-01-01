#!/usr/bin/env node
/**
 * Read-only audit of the task ↔ calendar-block link.
 *
 * A scheduled task points at its block (`tasks.scheduled_slot_id`) and the block
 * points back (`calendar_entries.source_entity_type = 'TASK'`,
 * `source_entity_id = task.id`). The two writes used to be separate statements,
 * so a failure between them could leave:
 *
 *   orphan_block  a live TASK block whose task does not point back at it
 *   orphan_slot   a task whose slot points at a missing or soft-deleted block
 *   duplicate     two live blocks claiming the same task (now rejected by the
 *                 unique index uk_calendar_entries_source_entity)
 *   foreign_block a live TASK block whose task does not exist at all
 *   scheduled_without_slot  a SCHEDULED task with no live block (bulk status
 *                 used to set SCHEDULED without creating a calendar block)
 *
 *   node scripts/audit-schedule-links.mjs          # report
 *   node scripts/audit-schedule-links.mjs --check  # exit 1 when any is non-zero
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

function count(sql) {
  const out = execFileSync('psql', [connectionString, '-At', '-c', sql], { env, encoding: 'utf8' });
  return Number(out.trim());
}

const checks = [
  {
    key: 'orphan_block',
    label: 'live TASK blocks whose task does not point back',
    sql: `SELECT count(*) FROM calendar_entries ce
           WHERE ce.source_entity_type = 'TASK' AND ce.deleted_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM tasks t
                WHERE t.id = ce.source_entity_id AND t.scheduled_slot_id = ce.id AND t.deleted_at IS NULL)`,
  },
  {
    key: 'orphan_slot',
    label: 'tasks whose slot points at a missing or deleted block',
    sql: `SELECT count(*) FROM tasks t
           WHERE t.scheduled_slot_id IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM calendar_entries ce
                WHERE ce.id = t.scheduled_slot_id AND ce.deleted_at IS NULL)`,
  },
  {
    key: 'duplicate',
    label: 'live blocks claiming the same task',
    sql: `SELECT count(*) FROM (
            SELECT source_entity_type, source_entity_id
              FROM calendar_entries
             WHERE source_entity_type IS NOT NULL AND source_entity_id IS NOT NULL AND deleted_at IS NULL
             GROUP BY 1, 2 HAVING count(*) > 1) d`,
  },
  {
    key: 'foreign_block',
    label: 'live TASK blocks whose task does not exist',
    sql: `SELECT count(*) FROM calendar_entries ce
           WHERE ce.source_entity_type = 'TASK' AND ce.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = ce.source_entity_id)`,
  },
  {
    key: 'scheduled_without_slot',
    label: 'SCHEDULED tasks with no live block (nothing to unschedule)',
    sql: `SELECT count(*) FROM tasks t
           WHERE t.status = 'SCHEDULED' AND t.deleted_at IS NULL
             AND (t.scheduled_slot_id IS NULL
                  OR NOT EXISTS (SELECT 1 FROM calendar_entries ce
                                  WHERE ce.id = t.scheduled_slot_id AND ce.deleted_at IS NULL))`,
  },
];

const report = {};
for (const check of checks) report[check.key] = count(check.sql);

const linked = count(`SELECT count(*) FROM calendar_entries
                       WHERE source_entity_type IS NOT NULL AND deleted_at IS NULL`);
const scheduled = count(`SELECT count(*) FROM tasks WHERE scheduled_slot_id IS NOT NULL AND deleted_at IS NULL`);

console.log(`linked blocks: ${linked} · tasks with a slot: ${scheduled}`);
for (const check of checks) console.log(`${report[check.key] === 0 ? 'ok  ' : 'FAIL'} ${check.key}: ${report[check.key]} — ${check.label}`);

const bad = Object.values(report).some((n) => n > 0);
if (process.argv.includes('--check') && bad) {
  console.error('SCHEDULE LINKS DRIFTED');
  process.exit(1);
}
console.log(bad ? 'SCHEDULE LINKS: drift found' : 'SCHEDULE LINKS OK');
