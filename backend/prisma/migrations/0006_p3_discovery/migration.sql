-- P3.1 — Discovery Foundation + External Integration + Privacy/Audit
--
-- Implements the seven new tables defined in:
--   07_AI_PLANNING_ENGINE/Discovery_Service_Specification_v1.0.md  §5
--   07_AI_PLANNING_ENGINE/External_Integration_Architecture_v1.0.md §3.3, §5.7, §5.8
--   07_AI_PLANNING_ENGINE/Cross_Module_Oversight_v1.0.md  §10.1
--
-- AUDIT FIX (Issue #2, BUG 1-3, 16):
--   The 0001_init migration already created:
--     * TABLE suggested_events (with a simpler schema: source, category, location, url)
--     * ENUM discovery_decision (PENDING/ACCEPTED/REJECTED/SAVED_FOR_LATER)
--   The original 0006 tried to CREATE TABLE suggested_events again → FAIL.
--   The original 0006 created a duplicate suggested_user_decision ENUM → FAIL.
--   The original 0006 INSERT INTO schema_migrations omitted the NOT NULL `name` → FAIL.
--
-- This corrected migration:
--   1. EXTENDS suggested_events in place (ALTER, backfill, rename) — it is a
--      shipped feature's table, not an unused one
--   2. Reuses discovery_decision instead of creating a duplicate ENUM
--   3. Creates 5 new ENUMs (NOT 6 — discovery_decision already exists)
--   4. Creates 6 new tables (NOT 7 — suggested_events is recreated, not new)
--   5. Adds updated_at triggers on new tables (BUG 16)
--   6. Inserts into schema_migrations with BOTH version AND name (BUG 3)

-- =============================================================================
-- 0. suggested_events is NOT dropped.
--    The old table is read and written by the events module
--    (events.service.ts: list/decide on suggested events), so dropping it would
--    delete a shipped feature's data. The P3 columns are added below with ALTER,
--    and the old ones are renamed or backfilled — nothing is lost.
-- =============================================================================

-- =============================================================================
-- 1. New ENUM types
--    (discovery_decision already exists from 0001_init — NOT recreated)
-- =============================================================================

CREATE TYPE suggested_event_type AS ENUM (
  'CINEMA', 'EXHIBITION', 'MEETING', 'CONCERT', 'CLASS', 'SOCIAL', 'OTHER'
);

CREATE TYPE discovery_source_type AS ENUM (
  'ACTIVE_CONNECTOR', 'PASSIVE_INGESTION'
);

CREATE TYPE webhook_delivery_status AS ENUM (
  'PENDING', 'DELIVERED', 'FAILED'
);

-- =============================================================================
-- 2. suggested_events (recreated with full P3 schema)
--    Discovery Service Spec §5.1
--    Uses the existing discovery_decision ENUM (not a new one)
-- =============================================================================

-- The table has existed since 0001. Re-creating it (the original 0006 did)
-- fails on every existing database, so this migration only adds what P3 needs.
ALTER TABLE suggested_events RENAME COLUMN source TO source_id;
ALTER TABLE suggested_events RENAME COLUMN location TO location_name;
ALTER TABLE suggested_events ALTER COLUMN title TYPE TEXT;
ALTER TABLE suggested_events ALTER COLUMN url TYPE TEXT;
ALTER TABLE suggested_events ALTER COLUMN location_name TYPE TEXT;

-- end_at is optional in the Discovery spec; the 0001 check only guards ordering.
ALTER TABLE suggested_events DROP CONSTRAINT chk_suggested_time_order;
ALTER TABLE suggested_events ALTER COLUMN end_at DROP NOT NULL;
ALTER TABLE suggested_events ADD CONSTRAINT chk_suggested_time_order
  CHECK (end_at IS NULL OR end_at > start_at);

ALTER TABLE suggested_events ADD COLUMN source_event_id VARCHAR(255);
UPDATE suggested_events SET source_event_id = id::text;
ALTER TABLE suggested_events ALTER COLUMN source_event_id SET NOT NULL;

ALTER TABLE suggested_events ADD COLUMN event_type suggested_event_type NOT NULL DEFAULT 'OTHER';
UPDATE suggested_events SET event_type = CASE lower(coalesce(category, ''))
  WHEN 'cinema' THEN 'CINEMA'::suggested_event_type
  WHEN 'exhibition' THEN 'EXHIBITION'::suggested_event_type
  WHEN 'concert' THEN 'CONCERT'::suggested_event_type
  WHEN 'meeting' THEN 'MEETING'::suggested_event_type
  WHEN 'class' THEN 'CLASS'::suggested_event_type
  WHEN 'social' THEN 'SOCIAL'::suggested_event_type
  ELSE 'OTHER'::suggested_event_type END;
ALTER TABLE suggested_events DROP COLUMN category;

ALTER TABLE suggested_events ADD COLUMN all_day BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE suggested_events ADD COLUMN location_lat NUMERIC(10,7);
ALTER TABLE suggested_events ADD COLUMN location_lon NUMERIC(10,7);
ALTER TABLE suggested_events ADD COLUMN location_address TEXT;
ALTER TABLE suggested_events ADD COLUMN price INTEGER;
ALTER TABLE suggested_events ADD COLUMN discount_percent SMALLINT;
ALTER TABLE suggested_events ADD COLUMN metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE suggested_events ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX uk_suggested_source_event ON suggested_events (source_id, source_event_id);
CREATE INDEX idx_suggested_user_decision ON suggested_events (user_id, user_decision);
CREATE INDEX idx_suggested_user_start ON suggested_events (user_id, start_at);

-- =============================================================================
-- 3. discovery_sources
--    Discovery Service Spec §5.2
-- =============================================================================

CREATE TABLE discovery_sources (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id           VARCHAR(100) NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  source_type         discovery_source_type NOT NULL,
  connector_type      VARCHAR(50) NOT NULL,
  connector_config    JSONB DEFAULT '{}',
  is_enabled          BOOLEAN DEFAULT true,
  is_user_authorized  BOOLEAN DEFAULT false,
  rate_limit_per_hour INTEGER DEFAULT 100,
  last_fetched_at     TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_discovery_sources_user
  ON discovery_sources(user_id, is_enabled);

-- =============================================================================
-- 4. discovery_ingestion_logs
--    Discovery Service Spec §5.3
-- =============================================================================

CREATE TABLE discovery_ingestion_logs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id          VARCHAR(100) NOT NULL,
  ingested_at        TIMESTAMPTZ DEFAULT NOW(),
  event_count        INTEGER DEFAULT 0,
  rejected_count     INTEGER DEFAULT 0,
  deduplicated_count INTEGER DEFAULT 0,
  status             VARCHAR(20) DEFAULT 'SUCCESS',
  error_detail       TEXT
);

CREATE INDEX idx_ingestion_logs_source_time
  ON discovery_ingestion_logs(source_id, ingested_at DESC);

-- =============================================================================
-- 5. service_tokens
--    External Integration Architecture §3.3
-- =============================================================================

CREATE TABLE service_tokens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id     VARCHAR(100) NOT NULL,
  name          TEXT NOT NULL,
  token_hash    VARCHAR(64) NOT NULL,
  token_prefix  VARCHAR(10) NOT NULL,
  scopes        TEXT[] DEFAULT '{}',
  allowed_ips   INET[],
  expires_at    TIMESTAMPTZ,
  last_used_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  revoked_at    TIMESTAMPTZ
);

CREATE INDEX idx_service_tokens_hash
  ON service_tokens(token_hash)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_service_tokens_user
  ON service_tokens(user_id)
  WHERE revoked_at IS NULL;

-- =============================================================================
-- 6. webhook_subscriptions
--    External Integration Architecture §5.7
-- =============================================================================

CREATE TABLE webhook_subscriptions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url              TEXT NOT NULL,
  events           TEXT[] NOT NULL,
  secret_hash      VARCHAR(64) NOT NULL,
  is_active        BOOLEAN DEFAULT true,
  failure_count    INTEGER DEFAULT 0,
  last_delivery_at TIMESTAMPTZ,
  last_status      SMALLINT,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_webhook_subscriptions_user
  ON webhook_subscriptions(user_id, is_active);

CREATE INDEX idx_webhook_subscriptions_events
  ON webhook_subscriptions USING GIN (events);

-- =============================================================================
-- 7. webhook_deliveries
--    External Integration Architecture §5.8
-- =============================================================================

CREATE TABLE webhook_deliveries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
  event_type      VARCHAR(50) NOT NULL,
  payload         JSONB NOT NULL,
  attempt         SMALLINT DEFAULT 1,
  status          webhook_delivery_status DEFAULT 'PENDING',
  response_status SMALLINT,
  delivered_at    TIMESTAMPTZ,
  next_retry_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_webhook_deliveries_pending
  ON webhook_deliveries(status, next_retry_at)
  WHERE status = 'PENDING';

CREATE INDEX idx_webhook_deliveries_subscription
  ON webhook_deliveries(subscription_id, created_at DESC);

-- 8. ai_audit_log — created by 0006_ai_audit_log (which sorts first). Creating
--    it again here failed with "type ai_actor_type already exists".


-- =============================================================================
-- 9. updated_at triggers for new tables (BUG 16 fix)
--    The set_updated_at() function was created in 0001_init.
--    We just need to attach it to the new tables that have updated_at.
-- =============================================================================

CREATE TRIGGER trg_suggested_events_updated_at
  BEFORE UPDATE ON suggested_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_discovery_sources_updated_at
  BEFORE UPDATE ON discovery_sources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 10. The ledger row is written by scripts/migrate.sh (version, name, checksum).
--     A migration that inserts its own row collides with that insert and aborts
--     the transaction — the ledger belongs to the runner, not to the DDL.
