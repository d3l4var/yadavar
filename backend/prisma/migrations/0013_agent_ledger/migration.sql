-- A0 — the agent run ledger.
--
-- Every agent turn is a run; every tool call inside it is a row. Two reasons this
-- is a table and not a log line:
--
--  * "What did the agent read?" must be answerable per user, from the database,
--    months later — that is the same promise the AI audit trail makes.
--  * A refused call is evidence the policy ran. A log that only records successes
--    cannot tell "nothing happened" from "it was blocked".
--
-- Payloads are NOT stored. Each row keeps a SHA-256 digest of the input and output
-- so a call can be recognised again without the ledger becoming a second copy of
-- the user's data — the thing a privacy-first product must not build.

CREATE TYPE agent_run_status AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');
CREATE TYPE agent_tool_kind AS ENUM ('read', 'write');
CREATE TYPE agent_call_status AS ENUM ('OK', 'DENIED', 'FAILED');

CREATE TABLE agent_runs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  correlation_id VARCHAR(100) NOT NULL,
  intent         VARCHAR(200),
  status         agent_run_status NOT NULL DEFAULT 'RUNNING',
  started_at     TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  finished_at    TIMESTAMPTZ(6)
);

CREATE INDEX idx_agent_runs_user ON agent_runs (user_id, started_at DESC);

CREATE TABLE agent_tool_calls (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  tool_name     VARCHAR(80) NOT NULL,
  tool_version  INTEGER NOT NULL,
  kind          agent_tool_kind NOT NULL,
  input_digest  VARCHAR(64),
  output_digest VARCHAR(64),
  status        agent_call_status NOT NULL,
  error_code    VARCHAR(40),
  duration_ms   INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT ck_agent_calls_duration CHECK (duration_ms >= 0)
);

CREATE INDEX idx_agent_calls_run ON agent_tool_calls (run_id, created_at);
CREATE INDEX idx_agent_calls_tool ON agent_tool_calls (tool_name, created_at DESC);
