-- AX-3: execution can end PARTIAL — some steps succeeded and some failed.
-- classifyExecution() already returns 'PARTIAL' and the API reports it, but
-- the enum created in 0018 did not contain the value, so approving a plan
-- with one failing step failed with 22P02 (invalid input value for enum).
-- ADD VALUE only; the new label is not used in this transaction.
ALTER TYPE agent_plan_status ADD VALUE IF NOT EXISTS 'PARTIAL';
