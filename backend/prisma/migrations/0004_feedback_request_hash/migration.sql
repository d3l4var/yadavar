-- P2.1 — feedback idempotency needs the request fingerprint, not just the key:
-- the same key with a different body must be rejected, while a replay of the
-- exact same request must return the previous result.
ALTER TABLE "ranking_feedback" ADD COLUMN "request_hash" VARCHAR(64);
