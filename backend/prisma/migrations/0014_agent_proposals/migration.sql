-- A2 — write tools are proposals first.
--
-- A write tool never runs because an agent asked for it. It runs because a human
-- approved a specific proposal, once, before it expired. That is the whole
-- difference between A1 and A2, and it lives in this table rather than in a flag:
-- an approval has an id, an owner, a decision and a deadline, and the apply path
-- cannot proceed without one.
--
-- The tool's input is stored verbatim because it *is* the thing being approved —
-- the user must see exactly what will happen, and a digest cannot be rendered.
-- The ledger still keeps digests only; this table is the pending intent, not a
-- history of user data.

CREATE TYPE agent_proposal_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

CREATE TABLE agent_proposals (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id        UUID REFERENCES agent_runs(id) ON DELETE SET NULL,
  tool_name     VARCHAR(80) NOT NULL,
  tool_version  INTEGER NOT NULL,
  input         JSONB NOT NULL,
  -- What the user is shown: one sentence, generated from the input, so approving
  -- is a decision about a sentence and not about a JSON blob.
  summary       VARCHAR(300) NOT NULL,
  status        agent_proposal_status NOT NULL DEFAULT 'PENDING',
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ(6) NOT NULL,
  decided_at    TIMESTAMPTZ(6),
  applied_at    TIMESTAMPTZ(6),
  result        JSONB,
  error_code    VARCHAR(40),

  CONSTRAINT ck_agent_proposals_expiry CHECK (expires_at > created_at)
);

CREATE INDEX idx_agent_proposals_user ON agent_proposals (user_id, status, created_at DESC);
CREATE INDEX idx_agent_proposals_run ON agent_proposals (run_id);
