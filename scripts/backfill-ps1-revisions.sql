-- Re-runnable copy of the 0008 backfill (migration.sql §L + §M).
--
-- The DDL in 0008 runs exactly once (the ledger guarantees it), but the data
-- mapping must be safe to run again: a repair after a partial catalogue import,
-- or a re-check during the parity window. Every statement is idempotent and the
-- guarantees at the end fail loudly instead of leaving a half-mapped catalogue.
--
-- Usage: psql -v ON_ERROR_STOP=1 -f scripts/backfill-ps1-revisions.sql

\set ON_ERROR_STOP on

BEGIN;

-- 1. One revision per model. Only a LOCAL provider may claim a data policy.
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

-- 2. One assertion per PS1 capability row, on the standard vocabulary.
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
  JOIN ai_models m ON m.id = c.model_id
  JOIN ai_model_revisions r
    ON r.model_id = c.model_id
   AND r.provider_model_identifier = m.code
   AND r.adapter_contract_version = 'v1'
ON CONFLICT (model_revision_id, capability_key) DO NOTHING;

-- 3. Pricing records.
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

-- 4. Guarantees.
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

  SELECT count(*) INTO external_verified
    FROM ai_model_revisions r
    JOIN ai_models m ON m.id = r.model_id
    JOIN ai_providers p ON p.id = m.provider_id
   WHERE p.kind = 'EXTERNAL' AND r.revision_status = 'VERIFIED';
  IF external_verified > 0 THEN
    RAISE EXCEPTION 'backfill: % external revisions were marked VERIFIED', external_verified;
  END IF;

  RAISE NOTICE 'backfill ok: % models, % assertions', models_total, caps_with_assert;
END $$;

COMMIT;
