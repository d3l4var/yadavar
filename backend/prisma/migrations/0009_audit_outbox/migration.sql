-- Audit durability — the outbox.
--
-- The audit trail is the artefact that proves what the AI saw and did. Today a
-- failed insert is logged and dropped: the request keeps working, the record is
-- gone. Writing inside the business transaction would make every AI request fail
-- with the database, which trades availability for a guarantee nobody asked for.
--
-- The outbox is the middle: the writer attempts the direct insert, and on failure
-- enqueues the same payload here. A background dispatcher drains the queue with
-- backoff. Nothing is lost, and no request is blocked by the audit table.
--
-- Additive only. The destructive 0009 described in the migration plan becomes
-- 0010.

CREATE TABLE audit_outbox (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  payload         JSONB NOT NULL,
  attempts        SMALLINT NOT NULL DEFAULT 0,
  last_error      VARCHAR(500),
  next_attempt_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dispatched_at   TIMESTAMPTZ(6),

  CONSTRAINT audit_outbox_pkey PRIMARY KEY (id),
  CONSTRAINT ck_audit_outbox_attempts CHECK (attempts >= 0)
);

-- Partial index: Prisma cannot express it, and only pending rows are ever read.
CREATE INDEX idx_audit_outbox_pending ON audit_outbox (next_attempt_at)
  WHERE dispatched_at IS NULL;
