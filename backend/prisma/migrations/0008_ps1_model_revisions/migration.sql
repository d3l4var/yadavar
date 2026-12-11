-- PS1 → Model Revision (PS1.5). Additive only: no DROP TABLE, no DROP COLUMN,
-- no data deletion. The PS1 resolver keeps working unchanged after this runs.
--
-- Design: 12_IMPLEMENTATION/PS1_to_ModelRevision_Migration_Plan_v1.0.md
-- Normative: 07_AI_PLANNING_ENGINE/Model_Capability_Registry_Specification_v1.0.md
--
-- Three parts:
--   A. vocabulary + settings + approval policies (configurable, no hardcoded numbers)
--   B. new registry tables (revisions, assertions, profiles, pricing, health)
--   C. additive columns on existing tables + backfill (idempotent, re-runnable)
--
-- Column renames are deliberately NOT done here: the PS1 resolver reads `code`,
-- `status`, `tokens_in/out` and `error_code`, and condition 5 of the approval
-- (old resolver must stay reversible) is cheaper to honour by adding the target
-- column and backfilling it. The renames belong to 0009, together with the
-- removal of the legacy tables.

-- =============================================================================
-- A. ENUM types
-- =============================================================================

CREATE TYPE ai_provider_status AS ENUM ('DRAFT', 'ACTIVE', 'SUSPENDED', 'RETIRED');
CREATE TYPE ai_revision_status AS ENUM ('DRAFT', 'TESTING', 'VERIFIED', 'SUSPENDED', 'DEPRECATED', 'RETIRED');
CREATE TYPE ai_support_level AS ENUM ('SUPPORTED', 'PARTIAL', 'UNSUPPORTED', 'UNKNOWN');
CREATE TYPE ai_verification_status AS ENUM ('UNVERIFIED', 'TESTING', 'VERIFIED', 'STALE', 'REVOKED');
CREATE TYPE ai_funding_source AS ENUM ('SUBSCRIPTION', 'BYOK');
CREATE TYPE ai_cost_status AS ENUM ('PROVIDER_REPORTED', 'ADAPTER_ESTIMATED', 'UNKNOWN');
CREATE TYPE ai_health_state AS ENUM ('HEALTHY', 'DEGRADED', 'UNAVAILABLE', 'UNKNOWN');
CREATE TYPE ai_vocabulary_kind AS ENUM ('MODEL_CAPABILITY', 'PRODUCT_FEATURE');

-- =============================================================================
-- B. Capability vocabulary — versioned rows, never an enum
--
-- A capability is a model ability; a product feature is not. `SEMANTIC_INDEX`
-- is a feature and is recorded as such, so the registry never learns a product
-- name. Adding a capability is a new row with a higher version, not an ALTER TYPE.
-- =============================================================================

CREATE TABLE ai_capability_vocabulary (
  key         VARCHAR(60) NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  kind        ai_vocabulary_kind NOT NULL DEFAULT 'MODEL_CAPABILITY',
  description VARCHAR(300),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_capability_vocabulary_pkey PRIMARY KEY (key),
  CONSTRAINT ck_ai_vocabulary_key CHECK (key ~ '^[A-Z][A-Z0-9_]*$')
);

INSERT INTO ai_capability_vocabulary (key, kind, description) VALUES
  ('GENERAL_REASONING',   'MODEL_CAPABILITY', 'Multi-step reasoning over the given context'),
  ('STRUCTURED_OUTPUT',   'MODEL_CAPABILITY', 'Reliable JSON/schema-conforming output'),
  ('TOOL_CALLING',        'MODEL_CAPABILITY', 'Emits tool calls that match a declared schema'),
  ('JSON_SCHEMA_STRICT',  'MODEL_CAPABILITY', 'Honours a strict JSON schema'),
  ('LONG_CONTEXT',        'MODEL_CAPABILITY', 'Usable context beyond the standard window'),
  ('PERSIAN_QUALITY',     'MODEL_CAPABILITY', 'Measured Persian output quality'),
  ('ENGLISH_QUALITY',     'MODEL_CAPABILITY', 'Measured English output quality'),
  ('MULTILINGUAL',        'MODEL_CAPABILITY', 'Quality across several languages'),
  ('LOW_LATENCY',         'MODEL_CAPABILITY', 'Interactive latency class'),
  ('CLASSIFICATION',      'MODEL_CAPABILITY', 'Assigns labels/categories to text'),
  ('SUMMARIZATION',       'MODEL_CAPABILITY', 'Condenses text without inventing content'),
  ('STREAMING',           'MODEL_CAPABILITY', 'Incremental output delivery'),
  ('IMAGE_INPUT',         'MODEL_CAPABILITY', 'Accepts image input'),
  ('AUDIO_INPUT',         'MODEL_CAPABILITY', 'Accepts audio input'),
  ('AUDIO_OUTPUT',        'MODEL_CAPABILITY', 'Produces audio output'),
  ('CANCELLATION',        'MODEL_CAPABILITY', 'Honours cancellation without partial side effects'),
  ('USAGE_REPORTING',     'MODEL_CAPABILITY', 'Returns trustworthy usage data'),
  ('EMBEDDING_GENERATION','MODEL_CAPABILITY', 'Produces vector embeddings'),
  -- Product features are recorded so the mapping is explicit and never mistaken
  -- for a model capability.
  ('SEMANTIC_INDEX',      'PRODUCT_FEATURE',  'Feature: semantic search over notes (built on EMBEDDING_GENERATION)');

-- =============================================================================
-- C. Registry settings — every open decision is configuration, not a constant
-- =============================================================================

CREATE TABLE ai_registry_settings (
  key        VARCHAR(80) NOT NULL,
  value      JSONB,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(100),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_registry_settings_pkey PRIMARY KEY (key)
);

-- NULL means "policy not decided yet" and the resolver must fail closed, not
-- fall back to a convenient default.
INSERT INTO ai_registry_settings (key, value, updated_by) VALUES
  ('evidence.expiry_days',                    'null'::jsonb, 'migration:0008'),
  ('policy.required_data_properties',         '[]'::jsonb,   'migration:0008'),
  ('health.degraded_error_rate',              'null'::jsonb, 'migration:0008'),
  ('health.open_after_failures',              'null'::jsonb, 'migration:0008'),
  ('pricing.refresh_days',                    'null'::jsonb, 'migration:0008'),
  ('ranking.default_weights',                 '{"quality":0.45,"latency":0.20,"cost":0.20,"reliability":0.15}'::jsonb, 'migration:0008'),
  ('quota.default_timezone',                  '"UTC"'::jsonb, 'migration:0008');

-- =============================================================================
-- D. Approval policies — roles live here, not in the resolver
-- =============================================================================

CREATE TABLE ai_approval_policies (
  action        VARCHAR(60) NOT NULL,
  required_role VARCHAR(60) NOT NULL,
  quorum        SMALLINT NOT NULL DEFAULT 1,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_approval_policies_pkey PRIMARY KEY (action),
  CONSTRAINT ck_ai_approval_quorum CHECK (quorum >= 1)
);

INSERT INTO ai_approval_policies (action, required_role, quorum) VALUES
  ('verify_revision',    'REGISTRY_REVIEWER',   1),
  ('suspend_revision',   'INCIDENT_RESPONDER',  1),
  ('publish_pricing',    'FINANCE_OPERATOR',    1),
  ('activate_provider',  'SECURITY_REVIEWER',   1);

-- =============================================================================
-- E. Model revisions — the immutable routing target
-- =============================================================================

CREATE TABLE ai_model_revisions (
  id                        UUID NOT NULL DEFAULT gen_random_uuid(),
  model_id                  UUID NOT NULL,
  provider_model_identifier VARCHAR(200) NOT NULL,
  api_compatibility_profile VARCHAR(100) NOT NULL DEFAULT 'default',
  adapter_id                VARCHAR(100) NOT NULL,
  adapter_contract_version  VARCHAR(20) NOT NULL DEFAULT 'v1',
  adapter_version_range     VARCHAR(60),
  revision_status           ai_revision_status NOT NULL DEFAULT 'DRAFT',
  context_window            INTEGER,
  max_output_tokens         INTEGER,
  supported_modalities      TEXT[] NOT NULL DEFAULT ARRAY['TEXT'],
  region_constraints        JSONB,
  data_policy               JSONB,
  rate_limit_profile_id     VARCHAR(60),
  verified_at               TIMESTAMPTZ(6),
  verified_by               VARCHAR(100),
  created_at                TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_model_revisions_pkey PRIMARY KEY (id),
  CONSTRAINT ai_model_revisions_model_id_fkey FOREIGN KEY (model_id)
    REFERENCES ai_models (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT uk_ai_revisions_identity UNIQUE (model_id, provider_model_identifier, adapter_contract_version),
  CONSTRAINT ck_ai_revisions_verified CHECK (
    (revision_status = 'VERIFIED') = (verified_at IS NOT NULL AND verified_by IS NOT NULL)
  ),
  CONSTRAINT ck_ai_revisions_window CHECK (
    (context_window IS NULL OR context_window > 0)
    AND (max_output_tokens IS NULL OR max_output_tokens > 0)
    AND (context_window IS NULL OR max_output_tokens IS NULL OR max_output_tokens <= context_window)
  )
);

CREATE INDEX idx_ai_revisions_eligible ON ai_model_revisions (model_id)
  WHERE revision_status = 'VERIFIED';
CREATE INDEX idx_ai_revisions_status ON ai_model_revisions (revision_status);

-- =============================================================================
-- F. Capability assertions — support and verification are separate axes
-- =============================================================================

CREATE TABLE ai_capability_assertions (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  model_revision_id   UUID NOT NULL,
  capability_key      VARCHAR(60) NOT NULL,
  support_level       ai_support_level NOT NULL DEFAULT 'UNKNOWN',
  verification_status ai_verification_status NOT NULL DEFAULT 'UNVERIFIED',
  quality_score       NUMERIC(5,4),
  quality_threshold   NUMERIC(5,4),
  evaluation_suite_version VARCHAR(60),
  evidence_refs       JSONB,
  max_input_tokens    INTEGER,
  notes               VARCHAR(300),
  verified_at         TIMESTAMPTZ(6),
  expires_at          TIMESTAMPTZ(6),
  created_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_capability_assertions_pkey PRIMARY KEY (id),
  CONSTRAINT ai_capability_assertions_model_revision_id_fkey FOREIGN KEY (model_revision_id)
    REFERENCES ai_model_revisions (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ai_capability_assertions_capability_key_fkey FOREIGN KEY (capability_key)
    REFERENCES ai_capability_vocabulary (key) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT uk_ai_assertions UNIQUE (model_revision_id, capability_key),
  CONSTRAINT ck_ai_assertions_verified CHECK (
    verification_status <> 'VERIFIED' OR verified_at IS NOT NULL
  ),
  CONSTRAINT ck_ai_assertions_score CHECK (
    (quality_score IS NULL OR quality_score BETWEEN 0 AND 1)
    AND (quality_threshold IS NULL OR quality_threshold BETWEEN 0 AND 1)
  ),
  CONSTRAINT ck_ai_assertions_expiry CHECK (expires_at IS NULL OR verified_at IS NULL OR expires_at > verified_at)
);

CREATE INDEX idx_ai_assertions_lookup
  ON ai_capability_assertions (capability_key, support_level, verification_status);

-- =============================================================================
-- G. Capability profiles — what a workflow needs, never which model
-- =============================================================================

CREATE TABLE ai_capability_profiles (
  profile_id      VARCHAR(60) NOT NULL,
  profile_version INTEGER NOT NULL DEFAULT 1,
  display_name    VARCHAR(120) NOT NULL,
  hard_constraints JSONB NOT NULL DEFAULT '{}'::jsonb,
  ranking_weights  JSONB,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_capability_profiles_pkey PRIMARY KEY (profile_id, profile_version),
  CONSTRAINT ck_ai_profiles_version CHECK (profile_version >= 1)
);

CREATE TABLE ai_capability_profile_requirements (
  profile_id       VARCHAR(60) NOT NULL,
  profile_version  INTEGER NOT NULL,
  capability_key   VARCHAR(60) NOT NULL,
  minimum_support  ai_support_level NOT NULL DEFAULT 'SUPPORTED',
  minimum_score    NUMERIC(5,4),
  evaluation_suite VARCHAR(60),

  CONSTRAINT ai_capability_profile_requirements_pkey
    PRIMARY KEY (profile_id, profile_version, capability_key),
  CONSTRAINT ai_capability_profile_requirements_profile_id_profile_vers_fkey
    FOREIGN KEY (profile_id, profile_version)
    REFERENCES ai_capability_profiles (profile_id, profile_version) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ai_capability_profile_requirements_capability_key_fkey FOREIGN KEY (capability_key)
    REFERENCES ai_capability_vocabulary (key) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_profile_req_score CHECK (minimum_score IS NULL OR minimum_score BETWEEN 0 AND 1)
);

-- Seed profiles: structure only, no approved production threshold.
-- `note_summarization` mirrors what PS1 does today so the parity gate has a
-- comparable target; it is inactive until T2.
INSERT INTO ai_capability_profiles (profile_id, profile_version, display_name, hard_constraints, ranking_weights, is_active)
VALUES
  ('note_summarization', 1, 'Note summarization',
   '{"modalities":["TEXT"],"dataClassesAllowed":["PUBLIC","STANDARD","PRIVATE_LOCAL_ONLY"],"localOnlyForPrivate":true}'::jsonb,
   '{"quality":0.45,"latency":0.20,"cost":0.20,"reliability":0.15}'::jsonb, true),
  ('quick_capture_parse', 1, 'Quick capture parsing',
   '{"modalities":["TEXT"],"maxLatencyClass":"INTERACTIVE","dataClassesAllowed":["PUBLIC","STANDARD","PRIVATE_LOCAL_ONLY"],"localOnlyForPrivate":true}'::jsonb,
   '{"quality":0.35,"latency":0.35,"cost":0.15,"reliability":0.15}'::jsonb, true),
  ('semantic_indexing', 1, 'Semantic indexing (feature)',
   '{"modalities":["TEXT"],"dataClassesAllowed":["PUBLIC","STANDARD","PRIVATE_LOCAL_ONLY"],"localOnlyForPrivate":true,"requiresEntitlement":"BACKGROUND_EXECUTION"}'::jsonb,
   '{"quality":0.40,"latency":0.10,"cost":0.40,"reliability":0.10}'::jsonb, true);

INSERT INTO ai_capability_profile_requirements (profile_id, profile_version, capability_key, minimum_support)
VALUES
  ('note_summarization', 1, 'SUMMARIZATION', 'SUPPORTED'),
  ('quick_capture_parse', 1, 'STRUCTURED_OUTPUT', 'SUPPORTED'),
  ('semantic_indexing', 1, 'EMBEDDING_GENERATION', 'SUPPORTED');

-- =============================================================================
-- H. Pricing records — versioned, never a constant in routing code
-- =============================================================================

CREATE TABLE ai_pricing_records (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  provider_id         UUID NOT NULL,
  model_revision_id   UUID,
  unit_type           VARCHAR(40) NOT NULL,
  rate                NUMERIC(14,8) NOT NULL,
  currency            CHAR(3) NOT NULL DEFAULT 'USD',
  billing_unit        VARCHAR(40) NOT NULL,
  effective_from      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  effective_to        TIMESTAMPTZ(6),
  retrieved_at        TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  source_url          VARCHAR(500),
  verification_status ai_verification_status NOT NULL DEFAULT 'UNVERIFIED',
  verified_by         VARCHAR(100),
  region              VARCHAR(60),
  service_mode        VARCHAR(60),
  created_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_pricing_records_pkey PRIMARY KEY (id),
  CONSTRAINT ai_pricing_records_provider_id_fkey FOREIGN KEY (provider_id)
    REFERENCES ai_providers (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ai_pricing_records_model_revision_id_fkey FOREIGN KEY (model_revision_id)
    REFERENCES ai_model_revisions (id) ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_pricing_rate CHECK (rate >= 0),
  CONSTRAINT ck_ai_pricing_window CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE INDEX idx_ai_pricing_lookup ON ai_pricing_records (model_revision_id, unit_type, effective_from DESC);

-- =============================================================================
-- I. Provider health — live usability, separate from verification
-- =============================================================================

CREATE TABLE ai_provider_health (
  provider_id       UUID NOT NULL,
  -- Part of the primary key, therefore NOT NULL: health is always observed for
  -- a specific revision, never for a provider in the abstract.
  model_revision_id UUID NOT NULL,
  state             ai_health_state NOT NULL DEFAULT 'UNKNOWN',
  observed_at       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason            VARCHAR(300),
  source            VARCHAR(60),

  CONSTRAINT ai_provider_health_pkey PRIMARY KEY (provider_id, model_revision_id),
  CONSTRAINT ai_provider_health_provider_id_fkey FOREIGN KEY (provider_id)
    REFERENCES ai_providers (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ai_provider_health_model_revision_id_fkey FOREIGN KEY (model_revision_id)
    REFERENCES ai_model_revisions (id) ON DELETE CASCADE ON UPDATE NO ACTION
);

-- =============================================================================
-- J. Additive columns on existing tables
-- =============================================================================

ALTER TABLE ai_providers
  ADD COLUMN status              ai_provider_status NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN endpoint_profile_id VARCHAR(60),
  ADD COLUMN supported_regions   TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN documentation_url   VARCHAR(500),
  ADD COLUMN terms_evidence      JSONB;

ALTER TABLE ai_models
  ADD COLUMN model_family VARCHAR(60);

ALTER TABLE ai_plans
  ADD COLUMN is_seed               BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN pricing_status        VARCHAR(20) NOT NULL DEFAULT 'SEED_ONLY',
  ADD COLUMN entitlements          JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN allowed_provider_kinds TEXT[] NOT NULL DEFAULT ARRAY['LOCAL'],
  ADD COLUMN quota_timezone        VARCHAR(60);

ALTER TABLE ai_entitlements
  ADD COLUMN funding_source                ai_funding_source NOT NULL DEFAULT 'SUBSCRIPTION',
  ADD COLUMN quota_timezone                VARCHAR(60),
  ADD COLUMN quota_timezone_effective_from TIMESTAMPTZ(6);

ALTER TABLE ai_model_invocations
  ADD COLUMN model_revision_id    UUID,
  ADD COLUMN request_id           VARCHAR(64),
  ADD COLUMN idempotency_key      VARCHAR(120),
  ADD COLUMN workflow_id          VARCHAR(60),
  ADD COLUMN task_class           VARCHAR(60),
  ADD COLUMN funding_source       ai_funding_source,
  ADD COLUMN adapter_version      VARCHAR(20),
  ADD COLUMN retry_count          SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN cached_input_tokens  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN other_billable_units JSONB,
  ADD COLUMN currency             CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN pricing_version      VARCHAR(40),
  ADD COLUMN cost_status          ai_cost_status NOT NULL DEFAULT 'UNKNOWN';

ALTER TABLE ai_model_invocations
  ADD CONSTRAINT ai_model_invocations_model_revision_id_fkey FOREIGN KEY (model_revision_id)
    REFERENCES ai_model_revisions (id) ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT ck_ai_invocations_retry CHECK (retry_count >= 0),
  ADD CONSTRAINT ck_ai_invocations_cached CHECK (cached_input_tokens >= 0);

CREATE INDEX idx_ai_invocations_workflow ON ai_model_invocations (workflow_id, created_at DESC);
CREATE INDEX idx_ai_invocations_idempotency ON ai_model_invocations (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Historical integrity: analyses keep a NULL revision. Guessing which model
-- produced an old analysis would fabricate history, so the column is nullable
-- and nothing is backfilled into it.
ALTER TABLE note_ai_analysis
  ADD COLUMN model_revision_id UUID;

ALTER TABLE note_ai_analysis
  ADD CONSTRAINT note_ai_analysis_model_revision_id_fkey FOREIGN KEY (model_revision_id)
    REFERENCES ai_model_revisions (id) ON DELETE SET NULL ON UPDATE NO ACTION;

-- =============================================================================
-- K. updated_at triggers for the new mutable tables
-- =============================================================================

CREATE TRIGGER trg_ai_model_revisions_updated_at BEFORE UPDATE ON ai_model_revisions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_capability_profiles_updated_at BEFORE UPDATE ON ai_capability_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_registry_settings_updated_at BEFORE UPDATE ON ai_registry_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- L. Backfill (idempotent — see scripts/backfill-ps1-revisions.sql for the
--    standalone, re-runnable copy used by the migration tests)
-- =============================================================================

-- L1. One revision per existing model. Only a LOCAL provider may claim a data
-- policy; an external one stays DRAFT until its policy is actually verified.
INSERT INTO ai_model_revisions (
  model_id, provider_model_identifier, adapter_id, adapter_contract_version,
  revision_status, context_window, max_output_tokens, data_policy, verified_at, verified_by
)
SELECT m.id,
       m.code,
       CASE WHEN p.kind = 'LOCAL' THEN 'local-extractive' ELSE 'unassigned' END,
       'v1',
       CASE WHEN p.kind = 'LOCAL' THEN 'VERIFIED'::ai_revision_status ELSE 'DRAFT'::ai_revision_status END,
       m.context_window,
       m.max_output_tokens,
       CASE WHEN p.kind = 'LOCAL'
            THEN '{"retention":"NONE","training_use":false,"regions":["local"],"subprocessors":[],"abuse_monitoring":false,"deletion_supported":true}'::jsonb
            ELSE NULL END,
       CASE WHEN p.kind = 'LOCAL' THEN now() ELSE NULL END,
       CASE WHEN p.kind = 'LOCAL' THEN 'migration:0008' ELSE NULL END
  FROM ai_models m
  JOIN ai_providers p ON p.id = m.provider_id
ON CONFLICT (model_id, provider_model_identifier, adapter_contract_version) DO NOTHING;

-- L2. One assertion per PS1 capability row, mapped onto the standard vocabulary.
INSERT INTO ai_capability_assertions (
  model_revision_id, capability_key, support_level, verification_status,
  quality_score, evaluation_suite_version, max_input_tokens, notes, verified_at
)
SELECT r.id,
       CASE c.capability
         WHEN 'SUMMARY'           THEN 'SUMMARIZATION'
         WHEN 'SUGGESTED_LABELS'  THEN 'CLASSIFICATION'
         WHEN 'SUGGESTED_ACTIONS' THEN 'STRUCTURED_OUTPUT'
         WHEN 'SEMANTIC_INDEX'    THEN 'EMBEDDING_GENERATION'
         WHEN 'PLANNING'          THEN 'GENERAL_REASONING'
         WHEN 'TOOL_CALLING'      THEN 'TOOL_CALLING'
         WHEN 'VISION'            THEN 'IMAGE_INPUT'
         WHEN 'EMBEDDING'         THEN 'EMBEDDING_GENERATION'
       END,
       CASE c.support
         WHEN 'NATIVE'      THEN 'SUPPORTED'::ai_support_level
         WHEN 'PROMPTED'    THEN 'PARTIAL'::ai_support_level
         WHEN 'UNSUPPORTED' THEN 'UNSUPPORTED'::ai_support_level
       END,
       CASE WHEN r.revision_status = 'VERIFIED'
            THEN 'VERIFIED'::ai_verification_status ELSE 'UNVERIFIED'::ai_verification_status END,
       (c.quality_tier::numeric / 5.0)::numeric(5,4),
       'ps1-contract-c1-c9',
       c.max_input_tokens,
       c.notes,
       CASE WHEN r.revision_status = 'VERIFIED' THEN now() ELSE NULL END
  FROM ai_model_capabilities c
  JOIN ai_model_revisions r
    ON r.model_id = c.model_id
   AND r.provider_model_identifier = (SELECT code FROM ai_models WHERE id = c.model_id)
   AND r.adapter_contract_version = 'v1'
ON CONFLICT (model_revision_id, capability_key) DO NOTHING;

-- L3. Pricing: PS1 stored cost per 1k tokens on the model; it becomes a record.
INSERT INTO ai_pricing_records (
  provider_id, model_revision_id, unit_type, rate, billing_unit,
  verification_status, verified_by, source_url
)
SELECT m.provider_id, r.id, 'INPUT_TOKEN', m.cost_input_per_1k, 'PER_1K_TOKENS',
       CASE WHEN p.kind = 'LOCAL' THEN 'VERIFIED'::ai_verification_status ELSE 'UNVERIFIED'::ai_verification_status END,
       CASE WHEN p.kind = 'LOCAL' THEN 'migration:0008' ELSE NULL END,
       'ps1:ai_models.cost_input_per_1k'
  FROM ai_models m
  JOIN ai_providers p ON p.id = m.provider_id
  JOIN ai_model_revisions r
    ON r.model_id = m.id AND r.provider_model_identifier = m.code AND r.adapter_contract_version = 'v1'
 WHERE NOT EXISTS (
   SELECT 1 FROM ai_pricing_records pr
    WHERE pr.model_revision_id = r.id AND pr.unit_type = 'INPUT_TOKEN'
 );

INSERT INTO ai_pricing_records (
  provider_id, model_revision_id, unit_type, rate, billing_unit,
  verification_status, verified_by, source_url
)
SELECT m.provider_id, r.id, 'OUTPUT_TOKEN', m.cost_output_per_1k, 'PER_1K_TOKENS',
       CASE WHEN p.kind = 'LOCAL' THEN 'VERIFIED'::ai_verification_status ELSE 'UNVERIFIED'::ai_verification_status END,
       CASE WHEN p.kind = 'LOCAL' THEN 'migration:0008' ELSE NULL END,
       'ps1:ai_models.cost_output_per_1k'
  FROM ai_models m
  JOIN ai_providers p ON p.id = m.provider_id
  JOIN ai_model_revisions r
    ON r.model_id = m.id AND r.provider_model_identifier = m.code AND r.adapter_contract_version = 'v1'
 WHERE NOT EXISTS (
   SELECT 1 FROM ai_pricing_records pr
    WHERE pr.model_revision_id = r.id AND pr.unit_type = 'OUTPUT_TOKEN'
 );

-- L4. PS1 provider enablement becomes a lifecycle status.
UPDATE ai_providers
   SET status = CASE WHEN is_enabled THEN 'ACTIVE'::ai_provider_status ELSE 'SUSPENDED'::ai_provider_status END
 WHERE status = 'ACTIVE' AND NOT is_enabled;

-- L5. Plans are seed data until a real cost model exists.
UPDATE ai_plans
   SET quota_timezone = 'UTC'
 WHERE quota_timezone IS NULL;

-- =============================================================================
-- M. Post-backfill guarantees — the migration fails loudly rather than leaving
--    a half-mapped catalogue behind.
-- =============================================================================

DO $$
DECLARE
  models_total      INTEGER;
  models_with_rev   INTEGER;
  caps_total        INTEGER;
  caps_with_assert  INTEGER;
  verified_no_owner INTEGER;
  external_verified INTEGER;
BEGIN
  SELECT count(*) INTO models_total FROM ai_models;
  SELECT count(DISTINCT model_id) INTO models_with_rev FROM ai_model_revisions;
  IF models_with_rev <> models_total THEN
    RAISE EXCEPTION 'backfill: % models but only % have a revision', models_total, models_with_rev;
  END IF;

  SELECT count(*) INTO caps_total FROM ai_model_capabilities;
  SELECT count(*) INTO caps_with_assert FROM ai_capability_assertions;
  IF caps_with_assert < caps_total THEN
    RAISE EXCEPTION 'backfill: % capability rows but only % assertions', caps_total, caps_with_assert;
  END IF;

  SELECT count(*) INTO verified_no_owner
    FROM ai_model_revisions WHERE revision_status = 'VERIFIED' AND verified_by IS NULL;
  IF verified_no_owner > 0 THEN
    RAISE EXCEPTION 'backfill: % verified revisions without a verifier', verified_no_owner;
  END IF;

  -- Condition 7: no external provider may be VERIFIED by this migration.
  SELECT count(*) INTO external_verified
    FROM ai_model_revisions r
    JOIN ai_models m ON m.id = r.model_id
    JOIN ai_providers p ON p.id = m.provider_id
   WHERE p.kind = 'EXTERNAL' AND r.revision_status = 'VERIFIED';
  IF external_verified > 0 THEN
    RAISE EXCEPTION 'backfill: % external revisions were marked VERIFIED', external_verified;
  END IF;

  RAISE NOTICE 'ps1->revision backfill ok: % models, % assertions', models_total, caps_with_assert;
END $$;
