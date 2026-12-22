-- Activity detail follow-ups (spec: Activity_Detail_Capture_and_Followups v1.0 §3)
-- Migration 0026
--
-- * notification_type gains DETAIL_REQUEST — the bell's "tell me the missing
--   main detail" question. (Adding the value only; runtime inserts use it in a
--   later transaction, so the single-transaction migrate.sh wrapper is happy.)
-- * activity_detail_gaps remembers which main detail of which entity is missing,
--   so a cut conversation or a background sweep can ask for it later.
--   Unique (user_id, entity_type, entity_id, field): a field is asked once;
--   dismissing is final for that field on that entity.

ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'DETAIL_REQUEST';

CREATE TABLE IF NOT EXISTS activity_detail_gaps (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type  TEXT        NOT NULL CHECK (entity_type IN ('TASK', 'CALENDAR_ENTRY', 'NOTE')),
  entity_id    UUID        NOT NULL,
  field        TEXT        NOT NULL,
  source       TEXT        NOT NULL CHECK (source IN ('CHAT', 'SWEEP')),
  status       TEXT        NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ANSWERED', 'DISMISSED')),
  question_key TEXT        NOT NULL,
  asked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at   TIMESTAMPTZ NULL,
  CONSTRAINT uq_activity_detail_gap UNIQUE (user_id, entity_type, entity_id, field)
);

CREATE INDEX IF NOT EXISTS idx_activity_detail_gaps_open
  ON activity_detail_gaps (user_id, status, asked_at DESC);
