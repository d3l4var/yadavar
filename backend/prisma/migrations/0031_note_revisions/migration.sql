-- Note change history (N-001..N-008 — «تاریخچهٔ تغییرات یادداشت»).
--
-- Every edit that changes a note's title or content keeps the previous state
-- here, stored in the same form the note itself is stored: PRIVATE content
-- stays encrypted with the same key envelope, never plaintext. Revisions belong
-- to the note and to the account — deleting either cascades.
CREATE TABLE note_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(500),
  content TEXT NOT NULL,
  privacy_level privacy_level NOT NULL DEFAULT 'PUBLIC',
  template_type note_template_type NOT NULL DEFAULT 'TEXT',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE INDEX idx_note_revisions_note
  ON note_revisions (note_id, created_at DESC);
CREATE INDEX idx_note_revisions_owner
  ON note_revisions (user_id, created_at DESC);
