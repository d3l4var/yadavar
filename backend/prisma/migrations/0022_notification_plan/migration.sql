-- A3.2: Proactive Change Sets — link a suggestion to its approvable plan
-- Migration 0022
--
-- A3.1 suggestions are notification rows only. A3.2 turns each suggestion
-- into a one-step `tasks.update` plan (built by an internal, LLM-free
-- template) that the user approves with a single click from the bell. The
-- link is what keeps the two honest: the notification can report whether its
-- plan is still PENDING, was applied, or expired, and the plan is
-- owner-scoped like every other agent_plans row.
--
-- Additive only:
--   * notifications gains a nullable agent_plan_id — user-created
--     notifications (the only other producer) keep it NULL.
--   * agent_plans' intent check gains PROACTIVE_SUGGEST next to
--     MULTI_STEP_PLAN; the sweep never writes MULTI_STEP_PLAN rows, and the
--     AX-1 check (ap_intent_check, migration 0018) would have rejected the
--     sweep's inserts with 23514.

ALTER TABLE notifications
  ADD COLUMN agent_plan_id UUID REFERENCES agent_plans(id) ON DELETE SET NULL;

CREATE INDEX idx_notifications_agent_plan
  ON notifications(agent_plan_id)
  WHERE agent_plan_id IS NOT NULL;

ALTER TABLE agent_plans DROP CONSTRAINT ap_intent_check;
ALTER TABLE agent_plans ADD CONSTRAINT ap_intent_check
  CHECK (intent IN ('MULTI_STEP_PLAN', 'PROACTIVE_SUGGEST'));
