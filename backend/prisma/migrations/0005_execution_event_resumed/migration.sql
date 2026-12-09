-- P2.1 audit: resuming after a pause must continue the same attempt, not open
-- a new one. Without an explicit RESUMED kind the engine cannot tell "I came
-- back to this" from "I started over", and every pause would look like a
-- failed attempt.
ALTER TYPE "execution_event_kind" ADD VALUE IF NOT EXISTS 'RESUMED';
