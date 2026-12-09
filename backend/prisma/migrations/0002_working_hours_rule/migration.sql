-- P2.1: day capacity comes from planning rules, so the rule type must exist
-- before any row can reference it. PostgreSQL does not allow using a freshly
-- added enum value inside the same transaction, hence a separate migration.
ALTER TYPE "planning_rule_type" ADD VALUE 'WORKING_HOURS';
