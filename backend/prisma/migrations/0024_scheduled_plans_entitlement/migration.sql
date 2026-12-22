-- A5.3/A5.4 — scheduled plan execution behind its own capability
-- Migration 0024
--
-- Decision 3 (entitlement): the new BACKGROUND_EXECUTION capability is granted to
-- STANDARD and PREMIUM plans (not FREE) — the gate reads ai_entitlements, so a
-- user with no row is on FREE and is refused with 403 ENTITLEMENT_REQUIRED.
-- Decision 4 (scheduled plans): a plan may be approved "to run at a time":
--   * agent_plan_status gains SCHEDULED (the tick's claim window);
--   * agent_plans gains scheduled_for (when it is due).
--
-- Additive only; no existing row changes state.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'BACKGROUND_EXECUTION';
ALTER TYPE agent_plan_status ADD VALUE IF NOT EXISTS 'SCHEDULED';

ALTER TABLE agent_plans ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ NULL;

UPDATE ai_plans
   SET allowed_capabilities = array_append(allowed_capabilities, 'BACKGROUND_EXECUTION'::ai_capability)
 WHERE code IN ('STANDARD', 'PREMIUM')
   AND NOT ('BACKGROUND_EXECUTION' = ANY(allowed_capabilities));
