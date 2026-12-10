-- PS1 — Model Registry & Resolution Layer (data model only; no provider is
-- selected and nothing here makes a network call).
--
-- Implements the tables defined in:
--   12_IMPLEMENTATION/PS1_Model_Registry_Audit_and_Data_Model_v1.0.md §4
----
-- Constraint names follow PostgreSQL's default (`<table>_<column>_fkey`) because
-- that is what Prisma generates; keeping them identical makes
-- `prisma migrate diff --from-url … --to-schema-datamodel …` return nothing,
-- so schema drift is visible instead of drowning in rename noise.
--
-- Architectural rule this migration encodes in DDL, not in prose:
--   * a LOCAL provider cannot carry a base_url or an auth mode, so "local" is a
--     database fact and not a convention that a future adapter may forget
--     (ck_ai_providers_local_no_network);
--   * routing is keyed by (capability, data_class), never by agent, so changing
--     a model cannot change planning, task or calendar logic;
--   * exactly one active routing rule per (capability, data_class) — enforced by
--     a partial unique index, which Prisma cannot express and therefore lives
--     here.

-- =============================================================================
-- 1. ENUM types
-- =============================================================================

CREATE TYPE ai_provider_kind AS ENUM ('LOCAL', 'EXTERNAL');
CREATE TYPE ai_auth_mode AS ENUM ('NONE', 'API_KEY', 'OAUTH', 'MTLS');
CREATE TYPE ai_model_status AS ENUM ('ACTIVE', 'DEPRECATED', 'RETIRED');
CREATE TYPE ai_capability AS ENUM (
  'SUMMARY', 'SUGGESTED_LABELS', 'SUGGESTED_ACTIONS',
  'SEMANTIC_INDEX', 'PLANNING', 'TOOL_CALLING', 'VISION', 'EMBEDDING'
);
CREATE TYPE ai_capability_support AS ENUM ('NATIVE', 'PROMPTED', 'UNSUPPORTED');
CREATE TYPE ai_data_class AS ENUM ('PUBLIC', 'STANDARD', 'PRIVATE_LOCAL_ONLY');
CREATE TYPE ai_invocation_outcome AS ENUM ('OK', 'ERROR', 'DENIED', 'TIMEOUT');

-- =============================================================================
-- 2. ai_providers — who can answer, and whether they are allowed to leave the box
-- =============================================================================

CREATE TABLE ai_providers (
  id             UUID NOT NULL DEFAULT gen_random_uuid(),
  code           VARCHAR(50) NOT NULL,
  display_name   VARCHAR(100) NOT NULL,
  kind           ai_provider_kind NOT NULL,
  base_url       VARCHAR(500),
  auth_mode      ai_auth_mode NOT NULL DEFAULT 'NONE',
  -- Name of the environment variable / secret-store key, never the secret.
  credential_ref VARCHAR(100),
  is_enabled     BOOLEAN NOT NULL DEFAULT true,
  metadata       JSONB,
  created_at     TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_providers_pkey PRIMARY KEY (id),
  CONSTRAINT uk_ai_providers_code UNIQUE (code),
  -- A local provider has nowhere to send data. This is the privacy invariant.
  CONSTRAINT ck_ai_providers_local_no_network CHECK (
    kind <> 'LOCAL' OR (base_url IS NULL AND auth_mode = 'NONE' AND credential_ref IS NULL)
  ),
  -- An external provider must name the credential it would use.
  CONSTRAINT ck_ai_providers_external_credential CHECK (
    kind <> 'EXTERNAL' OR (base_url IS NOT NULL AND auth_mode <> 'NONE' AND credential_ref IS NOT NULL)
  )
);

-- =============================================================================
-- 3. ai_models — the catalogue behind a provider
-- =============================================================================

CREATE TABLE ai_models (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  provider_id         UUID NOT NULL,
  code                VARCHAR(100) NOT NULL,
  display_name        VARCHAR(150) NOT NULL,
  context_window      INTEGER NOT NULL,
  max_output_tokens   INTEGER NOT NULL,
  cost_input_per_1k   NUMERIC(12,6) NOT NULL DEFAULT 0,
  cost_output_per_1k  NUMERIC(12,6) NOT NULL DEFAULT 0,
  status              ai_model_status NOT NULL DEFAULT 'ACTIVE',
  released_at         DATE,
  retired_at          TIMESTAMPTZ(6),
  is_enabled          BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_models_pkey PRIMARY KEY (id),
  CONSTRAINT uk_ai_models_provider_code UNIQUE (provider_id, code),
  CONSTRAINT ai_models_provider_id_fkey FOREIGN KEY (provider_id)
    REFERENCES ai_providers (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_models_window CHECK (context_window > 0 AND max_output_tokens > 0
    AND max_output_tokens <= context_window),
  CONSTRAINT ck_ai_models_cost CHECK (cost_input_per_1k >= 0 AND cost_output_per_1k >= 0),
  -- A retired model must say when; a live one must not claim a retirement date.
  CONSTRAINT ck_ai_models_retired CHECK (
    (status = 'RETIRED') = (retired_at IS NOT NULL)
  )
);

CREATE INDEX idx_ai_models_provider ON ai_models (provider_id);

-- =============================================================================
-- 4. ai_model_capabilities — normalised matrix, one row per (model, capability)
--    A JSONB blob would be unqueryable and unconstrained; the resolver needs to
--    ask "which enabled models support SUMMARY at tier >= 3" in one statement.
-- =============================================================================

CREATE TABLE ai_model_capabilities (
  model_id         UUID NOT NULL,
  capability       ai_capability NOT NULL,
  support          ai_capability_support NOT NULL DEFAULT 'NATIVE',
  quality_tier     SMALLINT NOT NULL DEFAULT 3,
  max_input_tokens INTEGER,
  notes            VARCHAR(300),
  created_at       TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_model_capabilities_pkey PRIMARY KEY (model_id, capability),
  CONSTRAINT ai_model_capabilities_model_id_fkey FOREIGN KEY (model_id)
    REFERENCES ai_models (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_model_capabilities_tier CHECK (quality_tier BETWEEN 1 AND 5),
  CONSTRAINT ck_ai_model_capabilities_input CHECK (max_input_tokens IS NULL OR max_input_tokens > 0)
);

CREATE INDEX idx_ai_model_capabilities_capability ON ai_model_capabilities (capability, quality_tier DESC);

-- =============================================================================
-- 5. ai_routing_rules — (capability, data_class) → model. Never keyed by agent.
-- =============================================================================

CREATE TABLE ai_routing_rules (
  id                  UUID NOT NULL DEFAULT gen_random_uuid(),
  capability          ai_capability NOT NULL,
  data_class          ai_data_class NOT NULL,
  preferred_model_id  UUID NOT NULL,
  fallback_model_id   UUID,
  priority            INTEGER NOT NULL DEFAULT 100,
  max_cost_per_call   NUMERIC(12,6),
  is_active           BOOLEAN NOT NULL DEFAULT true,
  notes               VARCHAR(300),
  created_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_routing_rules_pkey PRIMARY KEY (id),
  CONSTRAINT ai_routing_rules_preferred_model_id_fkey FOREIGN KEY (preferred_model_id)
    REFERENCES ai_models (id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT ai_routing_rules_fallback_model_id_fkey FOREIGN KEY (fallback_model_id)
    REFERENCES ai_models (id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_routing_rules_distinct CHECK (
    fallback_model_id IS NULL OR fallback_model_id <> preferred_model_id
  ),
  CONSTRAINT ck_ai_routing_rules_cost CHECK (max_cost_per_call IS NULL OR max_cost_per_call >= 0)
);

-- Exactly one active rule per (capability, data_class). Partial index: Prisma
-- cannot express it, so it is declared here (see skill note on partial indexes).
CREATE UNIQUE INDEX uk_ai_routing_rules_active
  ON ai_routing_rules (capability, data_class)
  WHERE is_active;

CREATE INDEX idx_ai_routing_rules_preferred ON ai_routing_rules (preferred_model_id);

-- =============================================================================
-- 6. Entitlement — what an account is allowed to spend, independent of models
-- =============================================================================

CREATE TABLE ai_plans (
  code                 VARCHAR(30) NOT NULL,
  display_name         VARCHAR(100) NOT NULL,
  allows_external      BOOLEAN NOT NULL DEFAULT false,
  daily_call_quota     INTEGER,
  monthly_token_quota  BIGINT,
  allowed_capabilities ai_capability[] NOT NULL DEFAULT '{}',
  created_at           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_plans_pkey PRIMARY KEY (code),
  CONSTRAINT ck_ai_plans_quota CHECK (
    (daily_call_quota IS NULL OR daily_call_quota >= 0)
    AND (monthly_token_quota IS NULL OR monthly_token_quota >= 0)
  )
);

CREATE TABLE ai_entitlements (
  user_id                  UUID NOT NULL,
  plan_code                VARCHAR(30) NOT NULL DEFAULT 'FREE',
  allow_external_override  BOOLEAN,
  daily_call_quota_override INTEGER,
  effective_from           TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  effective_to             TIMESTAMPTZ(6),
  created_at               TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at               TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_entitlements_pkey PRIMARY KEY (user_id),
  CONSTRAINT ai_entitlements_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT ai_entitlements_plan_code_fkey FOREIGN KEY (plan_code)
    REFERENCES ai_plans (code) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_entitlements_window CHECK (
    effective_to IS NULL OR effective_to > effective_from
  )
);

-- =============================================================================
-- 7. ai_model_invocations — the ledger quotas are counted from.
--    Deliberately separate from ai_audit_log: the audit trail answers "what did
--    the AI see?", this answers "what did it cost and which model answered?".
-- =============================================================================

CREATE TABLE ai_model_invocations (
  id           UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL,
  model_id     UUID,
  capability   ai_capability NOT NULL,
  data_class   ai_data_class NOT NULL,
  outcome      ai_invocation_outcome NOT NULL,
  tokens_in    INTEGER NOT NULL DEFAULT 0,
  tokens_out   INTEGER NOT NULL DEFAULT 0,
  cost_usd     NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms   INTEGER,
  trace_id     VARCHAR(64),
  error_code   VARCHAR(50),
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT ai_model_invocations_pkey PRIMARY KEY (id),
  CONSTRAINT ai_model_invocations_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE NO ACTION,
  -- SET NULL, not RESTRICT: retiring a model must not delete a user's ledger.
  CONSTRAINT ai_model_invocations_model_id_fkey FOREIGN KEY (model_id)
    REFERENCES ai_models (id) ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT ck_ai_model_invocations_tokens CHECK (tokens_in >= 0 AND tokens_out >= 0 AND cost_usd >= 0)
);

CREATE INDEX idx_ai_model_invocations_user_time
  ON ai_model_invocations (user_id, created_at DESC);
CREATE INDEX idx_ai_model_invocations_model_time
  ON ai_model_invocations (model_id, created_at DESC);
CREATE INDEX idx_ai_model_invocations_trace ON ai_model_invocations (trace_id);

-- =============================================================================
-- 8. updated_at triggers (same helper as 0001_init / 0006_p3_discovery)
-- =============================================================================

CREATE TRIGGER trg_ai_providers_updated_at BEFORE UPDATE ON ai_providers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_models_updated_at BEFORE UPDATE ON ai_models
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_routing_rules_updated_at BEFORE UPDATE ON ai_routing_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_plans_updated_at BEFORE UPDATE ON ai_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_ai_entitlements_updated_at BEFORE UPDATE ON ai_entitlements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 9. Reference data — the only provider that exists in PS1 is the local one.
--    No external provider row is inserted: selecting a vendor is a product
--    decision, not a migration.
-- =============================================================================

INSERT INTO ai_providers (code, display_name, kind, auth_mode, metadata)
VALUES ('local-extractive', 'Local Extractive (on-device rules)', 'LOCAL', 'NONE',
        '{"network": false, "deterministic": true}'::jsonb);

INSERT INTO ai_models (provider_id, code, display_name, context_window, max_output_tokens,
                       cost_input_per_1k, cost_output_per_1k, status, released_at)
SELECT p.id, 'local-extractive-v1', 'Local Extractive v1', 8000, 2000, 0, 0, 'ACTIVE', DATE '2026-01-01'
  FROM ai_providers p WHERE p.code = 'local-extractive';

INSERT INTO ai_model_capabilities (model_id, capability, support, quality_tier, max_input_tokens, notes)
SELECT m.id, c.capability::ai_capability, 'NATIVE', 2, 8000, c.note
  FROM ai_models m
  JOIN ai_providers p ON p.id = m.provider_id
  CROSS JOIN (VALUES
    ('SUMMARY', 'extractive, no invention'),
    ('SUGGESTED_LABELS', 'keyword themes'),
    ('SUGGESTED_ACTIONS', 'imperative sentences')
  ) AS c(capability, note)
 WHERE p.code = 'local-extractive' AND m.code = 'local-extractive-v1';

-- One active rule per (capability, data_class) so resolution never depends on
-- row order. PRIVATE_LOCAL_ONLY is routed to the same model today; the class
-- exists so a future external model can never be selected for it.
INSERT INTO ai_routing_rules (capability, data_class, preferred_model_id, priority, notes)
SELECT c.capability::ai_capability, d.data_class::ai_data_class, m.id, 100,
       'PS1 seed: the only capable model is local'
  FROM ai_models m
  JOIN ai_providers p ON p.id = m.provider_id
  CROSS JOIN (VALUES ('SUMMARY'), ('SUGGESTED_LABELS'), ('SUGGESTED_ACTIONS')) AS c(capability)
  CROSS JOIN (VALUES ('PUBLIC'), ('STANDARD'), ('PRIVATE_LOCAL_ONLY')) AS d(data_class)
 WHERE p.code = 'local-extractive' AND m.code = 'local-extractive-v1';

INSERT INTO ai_plans (code, display_name, allows_external, daily_call_quota, monthly_token_quota, allowed_capabilities)
VALUES
  ('FREE', 'Free', false, 200, 200000,
   ARRAY['SUMMARY','SUGGESTED_LABELS','SUGGESTED_ACTIONS']::ai_capability[]),
  ('STANDARD', 'Standard', true, 1000, 2000000,
   ARRAY['SUMMARY','SUGGESTED_LABELS','SUGGESTED_ACTIONS','SEMANTIC_INDEX']::ai_capability[]),
  ('PREMIUM', 'Premium', true, 5000, 20000000,
   ARRAY['SUMMARY','SUGGESTED_LABELS','SUGGESTED_ACTIONS','SEMANTIC_INDEX','PLANNING','TOOL_CALLING']::ai_capability[]);