#!/usr/bin/env node
/**
 * Migration test for 0008_ps1_model_revisions.
 *
 * Proves the seven approval conditions on a real PostgreSQL, not by reading the
 * SQL: empty database, database with PS1 data, incompatible data, re-run,
 * data preservation, historical integrity and rollback.
 *
 * Usage (inside the container, or anywhere psql can reach the server):
 *   PGPASSWORD=… node scripts/test-migration-0008.mjs
 *
 * It creates and drops its own scratch database (`yadavar_migcheck_0008`); it
 * never touches the dev or test database.
 */

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = join(ROOT, 'backend', 'prisma', 'migrations');
const SCRATCH = 'yadavar_migcheck_0008';
const PG = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '5432',
  user: process.env.PGUSER ?? 'yadavar',
  admin: process.env.PGADMIN_DB ?? 'postgres',
};

let failures = 0;
const record = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

function psql(args, db, { allowFailure = false } = {}) {
  try {
    return {
      ok: true,
      out: execFileSync(
        'psql',
        ['-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', db, ...args],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim(),
    };
  } catch (error) {
    if (!allowFailure) throw error;
    return { ok: false, out: `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() };
  }
}

const sql = (statement, db = SCRATCH) => psql(['-c', statement], db).out;
const sqlTry = (statement, db = SCRATCH) => psql(['-c', statement], db, { allowFailure: true });
const count = (table, db = SCRATCH) => Number(sql(`SELECT count(*) FROM ${table}`, db));
const ids = (table, db = SCRATCH) => sql(`SELECT string_agg(id::text, ',' ORDER BY id) FROM ${table}`, db);

function applyMigration(name) {
  psql(['-f', join(MIGRATIONS, name, 'migration.sql')], SCRATCH);
}

function main() {
  // ---------- 0. fresh scratch database ----------
  psql(['-c', `DROP DATABASE IF EXISTS ${SCRATCH}`], PG.admin);
  psql(['-c', `CREATE DATABASE ${SCRATCH} OWNER ${PG.user}`], PG.admin);
  record('scratch database created', true, SCRATCH);

  // ---------- 1. empty database: every migration applies ----------
  const migrations = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  // Everything up to 0007 first: 0008 is applied later, on top of PS1 data.
  const ps1Migrations = migrations.filter((name) => !name.startsWith('0008'));
  for (const name of ps1Migrations) applyMigration(name);
  const ps1Tables = Number(sql(`SELECT count(*) FROM information_schema.tables
                                 WHERE table_schema='public' AND table_name IN
                                 ('ai_providers','ai_models','ai_model_capabilities',
                                  'ai_routing_rules','ai_plans','ai_entitlements','ai_model_invocations')`));
  record('PS1 migrations apply to an empty database', ps1Tables === 7, `${ps1Migrations.length} migrations, ${ps1Tables}/7 tables`);

  // ---------- 2. PS1-shaped data, including a provider that is not local ----------
  sql(`
    INSERT INTO users (id, email, password_hash, timezone, locale)
    VALUES ('11111111-1111-1111-1111-111111111111', 'mig@yadavar.test', 'x', 'Asia/Tehran', 'fa');
    INSERT INTO notes (id, user_id, content, title)
    VALUES ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'متن یادداشت', 'یادداشت');
    INSERT INTO note_ai_analysis (id, note_id, analysis_type, result, confidence)
    VALUES ('33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222', 'SUMMARY', '{"summary":"x"}'::jsonb, 0.5);
    INSERT INTO ai_model_invocations (id, user_id, model_id, capability, data_class, outcome, tokens_in, tokens_out)
    SELECT '44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', m.id, 'SUMMARY', 'PUBLIC', 'OK', 10, 5
      FROM ai_models m LIMIT 1;
    INSERT INTO ai_providers (code, display_name, kind, base_url, auth_mode, credential_ref)
    VALUES ('mig-external', 'Migration External', 'EXTERNAL', 'https://example.invalid', 'API_KEY', 'MIG_KEY');
    INSERT INTO ai_models (provider_id, code, display_name, context_window, max_output_tokens, cost_input_per_1k, cost_output_per_1k)
    SELECT id, 'mig-external-v1', 'Migration External v1', 32000, 4000, 2, 8 FROM ai_providers WHERE code = 'mig-external';
    INSERT INTO ai_model_capabilities (model_id, capability, support, quality_tier)
    SELECT m.id, 'SUMMARY', 'NATIVE', 4 FROM ai_models m JOIN ai_providers p ON p.id = m.provider_id WHERE p.code = 'mig-external';
  `);

  const before = {
    models: count('ai_models'),
    capabilities: count('ai_model_capabilities'),
    invocations: ids('ai_model_invocations'),
    analyses: ids('note_ai_analysis'),
    providers: ids('ai_providers'),
  };
  record('PS1 fixture seeded', before.models === 2 && before.capabilities === 4, `${before.models} models, ${before.capabilities} capabilities`);

  // ---------- 3. apply 0008 on a database that already has data ----------
  applyMigration('0008_ps1_model_revisions');
  record('0008 applies on a database with PS1 data', true);

  // ---------- 4. data preservation (condition 2) ----------
  record('models preserved', count('ai_models') === before.models, `${count('ai_models')}/${before.models}`);
  record('capability rows preserved', count('ai_model_capabilities') === before.capabilities);
  record('provider ids preserved', ids('ai_providers') === before.providers);
  record('invocation rows preserved', ids('ai_model_invocations') === before.invocations);
  record('analysis rows preserved', ids('note_ai_analysis') === before.analyses);

  // ---------- 5. historical integrity (condition 3) ----------
  const stamped = Number(sql('SELECT count(*) FROM note_ai_analysis WHERE model_revision_id IS NOT NULL'));
  record('old analyses keep model_revision_id NULL', stamped === 0, `${stamped} stamped`);

  // ---------- 6. revisions and assertions ----------
  const revisions = Number(sql('SELECT count(*) FROM ai_model_revisions'));
  record('one revision per model', revisions === before.models, `${revisions}/${before.models}`);

  const localRevision = sql(`
    SELECT r.revision_status || '|' || coalesce(r.verified_by, '') || '|' || coalesce(r.data_policy::text, '')
      FROM ai_model_revisions r
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'LOCAL'`);
  record('local revision is VERIFIED with a verifier', localRevision.startsWith('VERIFIED|migration:0008|'), localRevision.slice(0, 40));
  record('local revision carries a data policy', localRevision.includes('"retention"'), '');

  const externalRevision = sql(`
    SELECT r.revision_status || '|' || coalesce(r.verified_by, '') || '|' || coalesce(r.data_policy::text, 'NULL')
      FROM ai_model_revisions r
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'EXTERNAL'`);
  record('external revision stays DRAFT', externalRevision.startsWith('DRAFT|'), externalRevision.slice(0, 30));
  record('external revision claims no data policy', externalRevision.includes('|NULL'), externalRevision.slice(0, 40));

  const mapped = sql(`
    SELECT string_agg(DISTINCT capability_key, ',' ORDER BY capability_key)
      FROM ai_capability_assertions a
      JOIN ai_model_revisions r ON r.id = a.model_revision_id
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'LOCAL'`);
  record(
    'capabilities mapped to the standard vocabulary',
    mapped === 'CLASSIFICATION,STRUCTURED_OUTPUT,SUMMARIZATION',
    mapped,
  );

  const score = sql(`
    SELECT a.quality_score || '|' || a.verification_status || '|' || a.evaluation_suite_version
      FROM ai_capability_assertions a
      JOIN ai_model_revisions r ON r.id = a.model_revision_id
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'LOCAL' AND a.capability_key = 'SUMMARIZATION'`);
  record('tier 2 becomes quality_score 0.4000', score.startsWith('0.4000|'), score);
  record('local assertion is VERIFIED by the contract suite', score.includes('|VERIFIED|ps1-contract-c1-c9'), score);

  const externalAssertion = sql(`
    SELECT a.verification_status FROM ai_capability_assertions a
      JOIN ai_model_revisions r ON r.id = a.model_revision_id
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'EXTERNAL'`);
  record('external assertion is UNVERIFIED', externalAssertion === 'UNVERIFIED', externalAssertion);

  record('pricing: two records per revision', count('ai_pricing_records') === before.models * 2, String(count('ai_pricing_records')));

  const externalVerified = Number(sql(`
    SELECT count(*) FROM ai_model_revisions r
      JOIN ai_models m ON m.id = r.model_id
      JOIN ai_providers p ON p.id = m.provider_id
     WHERE p.kind = 'EXTERNAL' AND r.revision_status = 'VERIFIED'`));
  record('no external revision is VERIFIED (condition 7)', externalVerified === 0, String(externalVerified));

  // ---------- 7. idempotency: re-run the backfill (condition 1) ----------
  const snapshot = {
    revisions: count('ai_model_revisions'),
    assertions: count('ai_capability_assertions'),
    pricing: count('ai_pricing_records'),
  };
  psql(['-f', join(ROOT, 'scripts', 'backfill-ps1-revisions.sql')], SCRATCH);
  psql(['-f', join(ROOT, 'scripts', 'backfill-ps1-revisions.sql')], SCRATCH);
  record(
    'backfill re-run creates no duplicates',
    count('ai_model_revisions') === snapshot.revisions &&
      count('ai_capability_assertions') === snapshot.assertions &&
      count('ai_pricing_records') === snapshot.pricing,
    `${snapshot.revisions}/${snapshot.assertions}/${snapshot.pricing}`,
  );

  // ---------- 8. incompatible data fails loudly ----------
  // Simulate an incomplete vocabulary: the key is removed (and the profile
  // requirement that references it) so the SEMANTIC_INDEX row below has nowhere
  // to map. The backfill must abort, not invent a key.
  sql(`DELETE FROM ai_capability_profile_requirements WHERE capability_key = 'EMBEDDING_GENERATION'`);
  sql(`DELETE FROM ai_capability_vocabulary WHERE key = 'EMBEDDING_GENERATION'`);
  sql(`
    INSERT INTO ai_models (provider_id, code, display_name, context_window, max_output_tokens)
    SELECT id, 'mig-semantic', 'Migration Semantic', 8000, 1000 FROM ai_providers WHERE code = 'mig-external';
    INSERT INTO ai_model_capabilities (model_id, capability, support, quality_tier)
    SELECT id, 'SEMANTIC_INDEX', 'NATIVE', 3 FROM ai_models WHERE code = 'mig-semantic';
  `);
  // The real path: the backfill itself must abort, because a SEMANTIC_INDEX row
  // maps to EMBEDDING_GENERATION and that key no longer exists.
  const incompatible = psql(['-f', join(ROOT, 'scripts', 'backfill-ps1-revisions.sql')], SCRATCH, { allowFailure: true });
  record(
    'an unmapped capability aborts instead of being mislabelled',
    !incompatible.ok && /foreign key|violates/i.test(incompatible.out),
    incompatible.ok ? 'accepted silently' : incompatible.out.split('\n')[0].slice(0, 90),
  );
  sql(`INSERT INTO ai_capability_vocabulary (key, kind, description)
       VALUES ('EMBEDDING_GENERATION', 'MODEL_CAPABILITY', 'Produces vector embeddings')`);
  sql(`INSERT INTO ai_capability_profile_requirements (profile_id, profile_version, capability_key, minimum_support)
       VALUES ('semantic_indexing', 1, 'EMBEDDING_GENERATION', 'SUPPORTED')`);
  psql(['-f', join(ROOT, 'scripts', 'backfill-ps1-revisions.sql')], SCRATCH);
  record(
    'the same backfill succeeds once the vocabulary is complete',
    Number(sql(`SELECT count(*) FROM ai_capability_assertions a JOIN ai_model_revisions r ON r.id = a.model_revision_id JOIN ai_models m ON m.id = r.model_id WHERE m.code = 'mig-semantic'`)) === 1,
  );

  // ---------- 9. rollback (condition 6) ----------
  const beforeRollback = {
    invocations: ids('ai_model_invocations'),
    analyses: ids('note_ai_analysis'),
    models: count('ai_models'),
    capabilities: count('ai_model_capabilities'),
  };
  psql(['-f', join(ROOT, 'scripts', 'rollback-0008.sql')], SCRATCH);

  const tables = sql(`SELECT count(*) FROM information_schema.tables
                       WHERE table_schema='public' AND table_name IN
                       ('ai_model_revisions','ai_capability_assertions','ai_capability_profiles',
                        'ai_capability_profile_requirements','ai_pricing_records','ai_provider_health',
                        'ai_registry_settings','ai_approval_policies','ai_capability_vocabulary')`);
  record('rollback removes every 0008 table', tables === '0', `${tables} left`);
  record('rollback keeps usage history', ids('ai_model_invocations') === beforeRollback.invocations);
  record('rollback keeps produced analyses', ids('note_ai_analysis') === beforeRollback.analyses);
  record('rollback keeps PS1 catalogue', count('ai_models') === beforeRollback.models && count('ai_model_capabilities') === beforeRollback.capabilities);

  const oldResolver = sql(`SELECT m.code || '|' || m.status || '|' || i.tokens_in
                             FROM ai_models m, ai_model_invocations i LIMIT 1`);
  record('old resolver columns still exist after rollback', oldResolver.split('|').length === 3, oldResolver);

  // ---------- 10. re-apply after rollback ----------
  const modelsBeforeReapply = count('ai_models');
  applyMigration('0008_ps1_model_revisions');
  record(
    '0008 re-applies after rollback',
    count('ai_model_revisions') === modelsBeforeReapply,
    `${count('ai_model_revisions')}/${modelsBeforeReapply}`,
  );

  psql(['-c', `DROP DATABASE IF EXISTS ${SCRATCH}`], PG.admin);
  console.log(`\n${failures === 0 ? 'MIGRATION OK' : 'MIGRATION FAILED'} (${failures} failure${failures === 1 ? '' : 's'})`);
  process.exit(failures === 0 ? 0 : 1);
}

try {
  main();
} catch (error) {
  console.error(error.stderr ?? error.message ?? error);
  process.exit(1);
}
