-- One block per task.
--
-- A task's calendar block is a single link (`tasks.scheduled_slot_id` ↔
-- `calendar_entries.source_entity_id`). Nothing in the database stopped a second
-- live entry from claiming the same task, so a race between two schedule calls
-- could leave two blocks pointing at one task. The partial unique index makes
-- the link a fact the database enforces instead of a convention.
--
-- Partial on purpose: a soft-deleted block keeps its history row and must not
-- compete with the live one.
--
-- Measured on the live database before writing this migration:
--   duplicate live pairs ......................... 0
--   TASK blocks whose task does not point back ... 0
--   tasks whose slot points at a deleted entry ... 1  (cleared below)

-- Orphan slot: the task points at a block that is gone (or was never there).
-- Clearing the pointer is the cleanup decision — the task keeps its status and
-- its history; only the dangling reference goes.
UPDATE tasks t
   SET scheduled_slot_id = NULL
 WHERE t.scheduled_slot_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
       FROM calendar_entries ce
      WHERE ce.id = t.scheduled_slot_id
        AND ce.deleted_at IS NULL
   );

CREATE UNIQUE INDEX IF NOT EXISTS uk_calendar_entries_source_entity
  ON calendar_entries (source_entity_type, source_entity_id)
  WHERE source_entity_type IS NOT NULL
    AND source_entity_id IS NOT NULL
    AND deleted_at IS NULL;
