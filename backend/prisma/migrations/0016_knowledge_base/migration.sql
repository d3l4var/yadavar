-- KAP-1: Knowledge Base Foundation
-- Migration 0016
--
-- Creates two tables:
--   knowledge_entries  — curated research/patterns for LLM augmentation
--   knowledge_usage_log — audit trail of which entries were used when
--
-- This migration is additive: no existing table is altered.
-- The tables are populated by scripts/seed-knowledge.mjs after migration.

-- 1. knowledge_entries
CREATE TABLE knowledge_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- classification
  category VARCHAR(50) NOT NULL,

  -- content
  title VARCHAR(200) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  content TEXT NOT NULL,

  -- retrieval metadata
  tags TEXT[] NOT NULL DEFAULT '{}',
  language VARCHAR(5) NOT NULL DEFAULT 'fa',

  -- provenance and credibility
  source_type VARCHAR(30) NOT NULL,
  source_ref TEXT,
  confidence NUMERIC(3,2) NOT NULL DEFAULT 0.50,

  -- control
  is_active BOOLEAN NOT NULL DEFAULT true,
  version INT NOT NULL DEFAULT 1,

  -- timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,

  -- integrity constraints
  CONSTRAINT kb_category_check CHECK (category IN (
    'adhd_research',
    'planning_method',
    'counsel_pattern',
    'task_decomposition',
    'time_management',
    'behavioral_nudge'
  )),
  CONSTRAINT kb_source_type_check CHECK (source_type IN (
    'scientific_paper',
    'clinical_guideline',
    'product_research',
    'expert_input'
  )),
  CONSTRAINT kb_confidence_check CHECK (confidence >= 0.0 AND confidence <= 1.0),
  CONSTRAINT kb_language_check CHECK (language IN ('fa', 'en'))
);

CREATE INDEX idx_kb_category_active ON knowledge_entries(category) WHERE is_active = true;
CREATE INDEX idx_kb_tags_active ON knowledge_entries USING GIN(tags) WHERE is_active = true;
CREATE INDEX idx_kb_language_active ON knowledge_entries(language) WHERE is_active = true;
CREATE INDEX idx_kb_confidence_active ON knowledge_entries(confidence DESC) WHERE is_active = true;

CREATE TRIGGER trg_knowledge_entries_updated_at
  BEFORE UPDATE ON knowledge_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 2. knowledge_usage_log — append-only audit
CREATE TABLE knowledge_usage_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  run_id UUID REFERENCES agent_runs(id) ON DELETE SET NULL,

  entry_ids UUID[] NOT NULL DEFAULT '{}',

  intent VARCHAR(30) NOT NULL,
  emotion VARCHAR(100),

  provider VARCHAR(50),
  tokens_used INT,
  response_accepted BOOLEAN NOT NULL DEFAULT true,
  rejection_reason VARCHAR(50),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_kb_usage_user ON knowledge_usage_log(user_id, created_at DESC);
CREATE INDEX idx_kb_usage_entry ON knowledge_usage_log USING GIN(entry_ids);

-- 3. ledger
INSERT INTO schema_migrations (version, name) VALUES ('0016_knowledge_base', 'KAP-1 Knowledge Base Foundation');
