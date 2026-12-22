-- A5.3/A5.4 — scheduled plan execution: schema half
-- Migration 0024
--
-- Decision 4 (scheduled plans): a plan may be approved "to run at a time":
--   * agent_plan_status gains SCHEDULED (the tick's claim window);
--   * agent_plans gains scheduled_for (when it is due).
--
-- Decision 3 (entitlement) adds the capability value here but deliberately does
-- NOT use it: migrate.sh runs one migration per transaction (psql -1) and
-- Postgres refuses to use an enum value added in the same transaction
-- ("unsafe use of new value"). The grant to STANDARD/PREMIUM lives in 0025.
--
-- Additive only; no existing row changes state.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'BACKGROUND_EXECUTION';
ALTER TYPE agent_plan_status ADD VALUE IF NOT EXISTS 'SCHEDULED';

ALTER TABLE agent_plans ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ NULL;
