-- P3.2 — make the P3.1 webhook tables usable.
--
-- 0006_p3_discovery already created `webhook_subscriptions` and
-- `webhook_deliveries` (External Integration §5.7–5.8), so this migration alters
-- them instead of creating a second copy.
--
-- Deviation from §5.7, and why: the spec names `secret_hash`. An HMAC signature
-- cannot be produced from a hash, so signing was impossible with that column
-- alone. The signing key is now stored *encrypted* (AES-256-GCM, the same
-- envelope as private notes) in `secret_encrypted`; `secret_hash` stays as a
-- short fingerprint for display. A subscription created before this migration has
-- no key and therefore cannot be signed for — it is disabled rather than left
-- silently failing on every delivery.

ALTER TABLE webhook_subscriptions
  ADD COLUMN secret_encrypted TEXT;

-- Rows from before this migration have no key: they can never be signed, so they
-- must not keep receiving (unsigned, unverifiable) deliveries.
UPDATE webhook_subscriptions
   SET is_active = FALSE
 WHERE secret_encrypted IS NULL;

ALTER TABLE webhook_deliveries
  ADD COLUMN last_error VARCHAR(500);

-- `next_retry_at` is the dispatcher's clock: NULL meant "never due", which turned
-- a queued delivery into a dead row. Backfill, then make it a real default.
UPDATE webhook_deliveries
   SET next_retry_at = created_at
 WHERE next_retry_at IS NULL;

ALTER TABLE webhook_deliveries
  ALTER COLUMN next_retry_at SET DEFAULT NOW(),
  ALTER COLUMN next_retry_at SET NOT NULL;

COMMENT ON COLUMN webhook_subscriptions.secret_encrypted IS
  'HMAC signing key, AES-256-GCM envelope (enc:v2:<key-id>:…). Never returned by the API.';
COMMENT ON COLUMN webhook_subscriptions.secret_hash IS
  'SHA-256 fingerprint of the signing key, for display only — a hash cannot sign.';
