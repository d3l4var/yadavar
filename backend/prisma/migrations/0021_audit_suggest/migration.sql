-- A3.1: a proactive suggestion is its own audit action.
-- A3 writes nothing on the user's behalf — it only creates a notification row —
-- so recording it as READ or WRITE would misstate what happened in the trail.
-- ADD VALUE only; the new label is not used in this transaction.
ALTER TYPE ai_audit_action ADD VALUE IF NOT EXISTS 'SUGGEST';
