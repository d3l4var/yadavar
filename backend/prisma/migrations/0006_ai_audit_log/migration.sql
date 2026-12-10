-- ============================================================
-- P3.1 — Audit Trail (Cross-Module Oversight §۱۰)
--
-- Every AI access to user data is recorded here: what was read, what was
-- written, and what was refused — with the privacy level and the autonomy level
-- that decided it. The user can read their own trail through
-- GET /users/me/ai-audit-log.
--
-- The table is append-only by intent: nothing in the product updates or deletes
-- a row except the user's own deletion cascade (ON DELETE CASCADE on users).
-- ============================================================

CREATE TYPE ai_actor_type AS ENUM ('DISCOVERY', 'PLANNING', 'AI_ENHANCEMENT', 'EXTERNAL');
CREATE TYPE ai_audit_action AS ENUM ('READ', 'WRITE', 'DENIED');
CREATE TYPE ai_audit_privacy AS ENUM ('PUBLIC', 'STANDARD', 'PRIVATE', 'NA');
CREATE TYPE ai_audit_autonomy AS ENUM ('AUTO', 'USER_APPROVAL', 'PENDING', 'DENIED', 'NA');

CREATE TABLE ai_audit_log (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "timestamp"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type     ai_actor_type NOT NULL,
  actor_id       VARCHAR(100),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action         ai_audit_action NOT NULL,
  target_entity  VARCHAR(50) NOT NULL,
  target_id      UUID,
  privacy_level  ai_audit_privacy NOT NULL DEFAULT 'NA',
  autonomy_level ai_audit_autonomy NOT NULL DEFAULT 'NA',
  reason         TEXT,
  metadata       JSONB
);

-- The user-facing query is always "my trail, newest first, in a date range".
CREATE INDEX idx_ai_audit_user_time ON ai_audit_log (user_id, "timestamp" DESC);
-- Refusals are the interesting rows when something goes wrong.
CREATE INDEX idx_ai_audit_denied ON ai_audit_log (user_id, "timestamp" DESC) WHERE action = 'DENIED';
