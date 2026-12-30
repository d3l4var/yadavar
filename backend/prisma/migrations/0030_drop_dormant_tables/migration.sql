-- Explicit disposition of dormant tables (#179 item 6).
--
-- The data census showed eight zero-row tables on the live deployment. Four of
-- them are active but on-demand (webhook_subscriptions, webhook_deliveries,
-- oauth_clients, oauth_tokens — rows appear when a user uses the feature) and
-- one is read-only by design (ai_provider_health: read by the model resolver,
-- writer still missing — recorded as a gap, not dropped).
--
-- The remaining three have no reader and no writer anywhere in the codebase and
-- no Prisma model: they were created by 0001_init / 0006_p3_discovery and never
-- wired. They are dropped here rather than left to look like a live capability.

DROP TABLE IF EXISTS discovery_ingestion_logs;
DROP TABLE IF EXISTS recurring_task_instances;
DROP TABLE IF EXISTS schedules;
