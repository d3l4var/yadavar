-- Rollback for 0008_ps1_model_revisions.
--
-- Scope: removes ONLY what 0008 added. It must not touch:
--   * ai_model_invocations rows (usage history),
--   * note_ai_analysis rows (produced analyses),
--   * any PS1 table's data (providers, models, capabilities, rules, plans).
--
-- Dropping the additive columns removes the new *fields*; the rows and their
-- original values stay. That is what makes this rollback safe: the PS1 resolver
-- only reads columns that existed before 0008.
--
-- Usage: psql -v ON_ERROR_STOP=1 -f scripts/rollback-0008.sql
-- Precondition: the API is stopped or the new resolver is disabled
-- (AI_REGISTRY_V2_ENABLED=false), otherwise requests will fail on missing columns.

\set ON_ERROR_STOP on

BEGIN;

-- 1. New columns on existing tables (FKs first).
ALTER TABLE note_ai_analysis DROP CONSTRAINT IF EXISTS note_ai_analysis_model_revision_id_fkey;
ALTER TABLE note_ai_analysis DROP COLUMN IF EXISTS model_revision_id;

ALTER TABLE ai_model_invocations DROP CONSTRAINT IF EXISTS ai_model_invocations_model_revision_id_fkey;
ALTER TABLE ai_model_invocations DROP CONSTRAINT IF EXISTS ck_ai_invocations_retry;
ALTER TABLE ai_model_invocations DROP CONSTRAINT IF EXISTS ck_ai_invocations_cached;
DROP INDEX IF EXISTS idx_ai_invocations_workflow;
DROP INDEX IF EXISTS idx_ai_invocations_idempotency;
ALTER TABLE ai_model_invocations
  DROP COLUMN IF EXISTS model_revision_id,
  DROP COLUMN IF EXISTS request_id,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS workflow_id,
  DROP COLUMN IF EXISTS task_class,
  DROP COLUMN IF EXISTS funding_source,
  DROP COLUMN IF EXISTS adapter_version,
  DROP COLUMN IF EXISTS retry_count,
  DROP COLUMN IF EXISTS cached_input_tokens,
  DROP COLUMN IF EXISTS other_billable_units,
  DROP COLUMN IF EXISTS currency,
  DROP COLUMN IF EXISTS pricing_version,
  DROP COLUMN IF EXISTS cost_status;

ALTER TABLE ai_entitlements
  DROP COLUMN IF EXISTS funding_source,
  DROP COLUMN IF EXISTS quota_timezone,
  DROP COLUMN IF EXISTS quota_timezone_effective_from;

ALTER TABLE ai_plans
  DROP COLUMN IF EXISTS is_seed,
  DROP COLUMN IF EXISTS pricing_status,
  DROP COLUMN IF EXISTS entitlements,
  DROP COLUMN IF EXISTS allowed_provider_kinds,
  DROP COLUMN IF EXISTS quota_timezone;

ALTER TABLE ai_models DROP COLUMN IF EXISTS model_family;

ALTER TABLE ai_providers
  DROP COLUMN IF EXISTS status,
  DROP COLUMN IF EXISTS endpoint_profile_id,
  DROP COLUMN IF EXISTS supported_regions,
  DROP COLUMN IF EXISTS documentation_url,
  DROP COLUMN IF EXISTS terms_evidence;

-- 2. Triggers, then the new tables in dependency order.
DROP TRIGGER IF EXISTS trg_ai_registry_settings_updated_at ON ai_registry_settings;
DROP TRIGGER IF EXISTS trg_ai_capability_profiles_updated_at ON ai_capability_profiles;
DROP TRIGGER IF EXISTS trg_ai_model_revisions_updated_at ON ai_model_revisions;

DROP TABLE IF EXISTS ai_provider_health;
DROP TABLE IF EXISTS ai_pricing_records;
DROP TABLE IF EXISTS ai_capability_profile_requirements;
DROP TABLE IF EXISTS ai_capability_profiles;
DROP TABLE IF EXISTS ai_capability_assertions;
DROP TABLE IF EXISTS ai_model_revisions;
DROP TABLE IF EXISTS ai_approval_policies;
DROP TABLE IF EXISTS ai_registry_settings;
DROP TABLE IF EXISTS ai_capability_vocabulary;

-- 3. Enum types.
DROP TYPE IF EXISTS ai_vocabulary_kind;
DROP TYPE IF EXISTS ai_health_state;
DROP TYPE IF EXISTS ai_cost_status;
DROP TYPE IF EXISTS ai_funding_source;
DROP TYPE IF EXISTS ai_verification_status;
DROP TYPE IF EXISTS ai_support_level;
DROP TYPE IF EXISTS ai_revision_status;
DROP TYPE IF EXISTS ai_provider_status;

-- 4. The ledger row, so the migration can be re-applied.
DELETE FROM schema_migrations WHERE version = '0008_ps1_model_revisions';

COMMIT;
