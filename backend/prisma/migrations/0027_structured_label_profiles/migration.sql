-- 0027 — safe, non-sensitive structured profiles for contextual labels.
-- Sensitive health, medication, allergy, body and reproductive data are deliberately excluded.
ALTER TABLE labels
  ADD COLUMN IF NOT EXISTS template_key VARCHAR(40);

DO $label_template$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_labels_template_key'
  ) THEN
    ALTER TABLE labels
      ADD CONSTRAINT ck_labels_template_key
      CHECK (template_key IS NULL OR template_key IN ('learning', 'healthcare', 'exercise', 'food'));
  END IF;
END $label_template$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_labels_user_template
  ON labels (user_id, template_key)
  WHERE template_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS label_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  CONSTRAINT uq_label_profiles_label UNIQUE (label_id),
  template_key VARCHAR(40) NOT NULL
    CHECK (template_key IN ('learning', 'healthcare', 'exercise', 'food')),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(preferences) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_label_profiles_template
  ON label_profiles (template_key, schema_version);
