-- P3.4 — OAuth 2.0 Authorization Code for third-party apps.
--
-- Three tables, because the three things have different lifetimes: a client is
-- registered once, a code lives for minutes and is consumed once, a token lives
-- for an hour (access) or a month (refresh) and can be revoked.
--
-- Secrets are stored as SHA-256 hashes: unlike a webhook signing key, nothing ever
-- needs the plaintext back — the client presents it and we compare hashes.

CREATE TABLE oauth_clients (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name               VARCHAR(120) NOT NULL,
  client_id          VARCHAR(64) NOT NULL,
  client_secret_hash VARCHAR(64) NOT NULL,
  redirect_uris      TEXT[] NOT NULL,
  scopes             TEXT[] NOT NULL,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT uk_oauth_clients_client_id UNIQUE (client_id),
  -- A redirect URI list is the whole security model of the code flow: it must not
  -- be empty, and it must not be unbounded.
  CONSTRAINT ck_oauth_clients_redirects CHECK (array_length(redirect_uris, 1) BETWEEN 1 AND 10),
  CONSTRAINT ck_oauth_clients_scopes CHECK (array_length(scopes, 1) BETWEEN 1 AND 20)
);

CREATE INDEX idx_oauth_clients_user ON oauth_clients (user_id);

CREATE TABLE oauth_authorization_codes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    UUID NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash    VARCHAR(64) NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes       TEXT[] NOT NULL,
  expires_at   TIMESTAMPTZ(6) NOT NULL,
  consumed_at  TIMESTAMPTZ(6),
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT uk_oauth_codes_hash UNIQUE (code_hash)
);

CREATE INDEX idx_oauth_codes_client ON oauth_authorization_codes (client_id);

CREATE TABLE oauth_tokens (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id           UUID NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token_hash   VARCHAR(64) NOT NULL,
  refresh_token_hash  VARCHAR(64) NOT NULL,
  scopes              TEXT[] NOT NULL,
  access_expires_at   TIMESTAMPTZ(6) NOT NULL,
  refresh_expires_at  TIMESTAMPTZ(6) NOT NULL,
  revoked_at          TIMESTAMPTZ(6),
  created_at          TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT uk_oauth_tokens_access UNIQUE (access_token_hash),
  CONSTRAINT uk_oauth_tokens_refresh UNIQUE (refresh_token_hash)
);

CREATE INDEX idx_oauth_tokens_user ON oauth_tokens (user_id);
CREATE INDEX idx_oauth_tokens_client ON oauth_tokens (client_id);
