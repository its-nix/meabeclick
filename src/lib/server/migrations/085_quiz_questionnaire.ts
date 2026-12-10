export const sql = `
ALTER TABLE booking_questionnaires ADD COLUMN draft_answers_json TEXT;

CREATE TABLE quiz_tree_approvals (
  tree_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  approved_by INTEGER NOT NULL REFERENCES teachers(id),
  approved_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (tree_id, version)
);
`;
