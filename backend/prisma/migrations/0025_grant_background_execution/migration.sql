-- A5.3 — grant BACKGROUND_EXECUTION to STANDARD and PREMIUM
-- Migration 0025
--
-- The value itself is added in 0024; using it has to happen in a later
-- transaction (migrate.sh wraps each migration in psql -1), which is why this
-- is its own migration.
--
-- FREE stays without the capability: a user with no ai_entitlements row is on
-- FREE, so scheduling a plan fails closed with 403 ENTITLEMENT_REQUIRED until an
-- administrator grants STANDARD or PREMIUM.

UPDATE ai_plans
   SET allowed_capabilities = array_append(allowed_capabilities, 'BACKGROUND_EXECUTION'::ai_capability)
 WHERE code IN ('STANDARD', 'PREMIUM')
   AND NOT ('BACKGROUND_EXECUTION' = ANY(allowed_capabilities));
