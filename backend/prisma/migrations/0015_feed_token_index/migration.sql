-- P3.1 post-audit — make the feed token lookup indexable.
--
-- `validateFeedToken` filters on `preferences->>'calendarFeedToken'`, which is a
-- sequential scan over every user row. A calendar client polls the feed, so this is
-- the one query in the product that runs on a timer nobody controls.
--
-- Plain expression index, not partial. A partial index (`WHERE preferences ?
-- 'calendarFeedToken'`) looks tighter but is unusable here: PostgreSQL only uses a
-- partial index when the query's WHERE provably implies the index predicate, and
-- `->> = 'abc'` does not imply `? 'calendarFeedToken'` to the planner. Verified with
-- EXPLAIN on the live database — the partial version was never chosen, even with
-- `enable_seqscan = off`. B-tree already skips NULLs, so a plain index is barely
-- larger and actually gets used.

CREATE INDEX idx_users_calendar_feed_token
  ON users ((preferences ->> 'calendarFeedToken'));
