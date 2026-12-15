-- KAP-9: semantic retrieval, computed locally.
--
-- The embedding column lives on `knowledge_entries` rather than in a side table: one
-- row per entry, one vector per row, no join, and a missing vector is simply NULL.
-- `double precision[]` rather than pgvector: with a curated corpus in the thousands,
-- cosine similarity in the API process is fast enough, and this migration must not
-- require a PostgreSQL extension the deployment may not have.
--
-- The model name is stored with the vector because an embedding is meaningless without
-- knowing what produced it: swapping models must invalidate the old vectors, not mix
-- two geometries in one column.

-- `NOT NULL DEFAULT '{}'`, not NULL: Prisma cannot filter a scalar list for NULL, so
-- "no vector yet" has to be an empty array or the backfill query silently matches nothing
-- (it did, on the first run: embedded 0 of 25).
ALTER TABLE knowledge_entries
  ADD COLUMN IF NOT EXISTS embedding double precision[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS embedding_model varchar(60),
  ADD COLUMN IF NOT EXISTS embedded_at timestamptz;

-- Only the rows that can be searched semantically; the tag path ignores this index.
CREATE INDEX IF NOT EXISTS idx_kb_embedded ON knowledge_entries(embedded_at)
  WHERE cardinality(embedding) > 0 AND is_active = true;
