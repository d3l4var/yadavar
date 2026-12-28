-- 0028 — explicit, scoped consent for future sensitive label-profile data.
-- This migration stores consent metadata only; no medical or other sensitive values.
CREATE TABLE label_profile_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  purpose VARCHAR(40) NOT NULL CHECK (purpose IN ('assistant_personalization', 'reminders', 'recommendations', 'planning')),
  scopes TEXT[] NOT NULL CHECK (cardinality(scopes) > 0),
  consent_version INTEGER NOT NULL DEFAULT 1 CHECK (consent_version > 0),
  granted_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ(6),
  revoked_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT ck_label_profile_consent_expiry CHECK (expires_at IS NULL OR expires_at > granted_at),
  CONSTRAINT ck_label_profile_consent_revocation CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

-- Only one non-revoked grant for a purpose can exist; expired grants are
-- explicitly closed by the service before a replacement is created.
CREATE UNIQUE INDEX uq_label_profile_active_consent
  ON label_profile_consents (user_id, label_id, purpose)
  WHERE revoked_at IS NULL;
CREATE INDEX idx_label_profile_consents_owner
  ON label_profile_consents (user_id, label_id, granted_at DESC);

-- Append-only history of consent decisions. Never place sensitive values here.
CREATE TABLE label_profile_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_id UUID NOT NULL REFERENCES label_profile_consents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  event_type VARCHAR(16) NOT NULL CHECK (event_type IN ('GRANTED', 'REVOKED', 'EXPIRED')),
  actor_type VARCHAR(16) NOT NULL CHECK (actor_type IN ('USER', 'SYSTEM')),
  policy_version INTEGER NOT NULL CHECK (policy_version > 0),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object')
);
CREATE INDEX idx_label_profile_consent_events_owner
  ON label_profile_consent_events (user_id, label_id, created_at DESC);
CREATE INDEX idx_label_profile_consent_events_consent
  ON label_profile_consent_events (consent_id, created_at DESC);
