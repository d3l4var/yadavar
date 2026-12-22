-- BYOK: a user's own AI provider (base URL, key, model) — migration 0023
--
-- One row per user; an absent row means "use the deployment provider"
-- (LLM_API_KEY), which stays the default. The key is stored encrypted with the
-- same AES-GCM envelope as private note content and webhook secrets; only the
-- last four characters are kept in clear, for the settings screen.
--
-- Additive only: a new table and nothing else.

CREATE TABLE user_ai_providers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  base_url          TEXT NOT NULL,
  api_key_encrypted TEXT NOT NULL,
  api_key_hint      VARCHAR(4) NOT NULL,
  model             VARCHAR(120) NOT NULL,
  verified_at       TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
