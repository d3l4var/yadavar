-- P3.1 — Discovery Foundation + External Integration + Privacy/Audit
--
-- Implements the seven new tables defined in:
--   07_AI_PLANNING_ENGINE/Discovery_Service_Specification_v1.0.md  §5
--   07_AI_PLANNING_ENGINE/External_Integration_Architecture_v1.0.md §3.3, §5.7, §5.8
--   07_AI_PLANNING_ENGINE/Cross_Module_Oversight_v1.0.md  §10.1
--
-- Non-interference guarantee (P3 Integration Alignment §10):
--   * No ALTER TABLE on existing tables
--   * No DROP TABLE
--   * No changes to existing ENUMs
--   * All additions are new tables + new ENUMs — fully backward compatible

-- =============================================================================
-- 1. ENUM types
-- =============================================================================

CREATE TYPE suggested_event_type AS ENUM (
  'CINEMA', 'EXHIBITION', 'MEETING', 'CONCERT', 'CLASS', 'SOCIAL', 'OTHER'
);

CREATE TYPE suggested_user_decision AS ENUM (
  'PENDING', 'ACCEPTED', 'REJECTED', 'SAVED_FOR_LATER'
);

CREATE TYPE discovery_source_type AS ENUM (
  'ACTIVE_CONNECTOR', 'PASSIVE_INGESTION'
);

CREATE TYPE ai_actor_type AS ENUM (
  'DISCOVERY', 'PLANNING', 'AI_ENHANCEMENT', 'EXTERNAL'
);

CREATE TYPE ai_audit_action AS ENUM (
  'READ', 'WRITE', 'DENIED'
);

CREATE TYPE webhook_delivery_status AS ENUM (
  'PENDING', 'DELIVERED', 'FAILED'
);

-- =============================================================================
-- 2. suggested_events
--    Discovery Service Spec §5.1
-- =============================================================================

CREATE TABLE suggested_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id       VARCHAR(100) NOT NULL,
  source_event_id VARCHAR(255) NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT,
  event_type      suggested_event_type NOT NULL,
  start_at        TIMESTAMPTZ NOT NULL,
  end_at          TIMESTAMPTZ,
  all_day         BOOLEAN DEFAULT false,
  location_lat    NUMERIC(10,7),
  location_lon    NUMERIC(10,7),
  location_name   TEXT,
  location_address TEXT,
  url             TEXT,
  price           INTEGER,
  discount_percent SMALLINT,
  metadata        JSONB DEFAULT '{}',
  discovery_metadata JSONB DEFAULT '{}',
  user_decision   suggested_user_decision DEFAULT 'PENDING',
  decided_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(source_id, source_event_id)
);

CREATE INDEX idx_suggested_user_decision
  ON suggested_events(user_id, user_decision);

CREATE INDEX idx_suggested_user_start
  ON suggested_events(user_id, start_at);

CREATE INDEX idx_suggested_source
  ON suggested_events(source_id, source_event_id);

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
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id         VARCHAR(100) NOT NULL,
  ingested_at       TIMESTAMPTZ DEFAULT NOW(),
  event_count       INTEGER DEFAULT 0,
  rejected_count    INTEGER DEFAULT 0,
  deduplicated_count INTEGER DEFAULT 0,
  status            VARCHAR(20) DEFAULT 'SUCCESS',
  error_detail      TEXT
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

-- Only one active token per hash — lookup index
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
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  events          TEXT[] NOT NULL,
  secret_hash     VARCHAR(64) NOT NULL,
  is_active       BOOLEAN DEFAULT true,
  failure_count   INTEGER DEFAULT 0,
  last_delivery_at TIMESTAMPTZ,
  last_status     SMALLINT,
  created_at      TIMESTAMPTZ DEFAULT NOW()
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

-- =============================================================================
-- 8. ai_audit_log
--    Cross-Module Oversight §10.1
-- =============================================================================

CREATE TABLE ai_audit_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp     TIMESTAMPTZ DEFAULT NOW(),
  actor_type    ai_actor_type NOT NULL,
  actor_id      VARCHAR(100),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action        ai_audit_action NOT NULL,
  target_entity VARCHAR(50),
  target_id     UUID,
  privacy_level VARCHAR(10),
  autonomy_level VARCHAR(20),
  reason        TEXT,
  metadata      JSONB DEFAULT '{}'
);

CREATE INDEX idx_audit_user_time
  ON ai_audit_log(user_id, timestamp DESC);

CREATE INDEX idx_audit_actor
  ON ai_audit_log(actor_type, timestamp DESC);

CREATE INDEX idx_audit_action
  ON ai_audit_log(action, timestamp DESC);

-- =============================================================================
-- Record migration
-- =============================================================================

INSERT INTO schema_migrations (version) VALUES ('0006_p3_discovery')
ON CONFLICT DO NOTHING;
