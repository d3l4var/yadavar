-- P0 — recurrence patterns had no owner.
--
-- `POST /calendar/recurrence-patterns` created a row with no `user_id`, so a
-- pattern made by one account was global: any other account could reference it by
-- id, and nothing in the schema said who it belonged to. That is a tenant-isolation
-- hole, not a missing convenience.
--
-- The column is nullable on purpose: rows created before this migration have no
-- attributable owner, and inventing one would be worse than admitting it. New rows
-- always carry the caller (the service sets it), and nothing reads a pattern
-- without filtering on the owner.

ALTER TABLE recurrence_patterns
  ADD COLUMN user_id UUID REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX idx_recurrence_patterns_user ON recurrence_patterns (user_id);

COMMENT ON COLUMN recurrence_patterns.user_id IS
  'Owner. NULL only for rows created before 0012, which have no attributable owner.';
