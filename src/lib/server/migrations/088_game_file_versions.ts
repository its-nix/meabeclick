/**
 * Migration 088 — the practice-game JSON files as they were read from Drive.
 *
 * The file in Drive is what a person edits; this is the history of what the
 * site read from it. A row is one exact content of one file and its content
 * never changes. A file the site could not use keeps its `error` and can never
 * be approved.
 *
 * `approval` orders the approvals of one file: the highest one is the version
 * students may play. No approval means only the file the site itself wrote is
 * accepted, as before this table.
 */
export const sql = `
CREATE TABLE game_file_versions (
  file_id     TEXT NOT NULL,
  sha256      TEXT NOT NULL CHECK (length(sha256) = 64),
  booking_id  INTEGER NOT NULL REFERENCES bookings_v2(id) ON DELETE CASCADE,
  revision    TEXT NOT NULL,
  content     TEXT NOT NULL,
  error       TEXT,
  seen_at     TEXT NOT NULL,
  approval    INTEGER,
  approved_by INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
  approved_at TEXT,
  PRIMARY KEY (file_id, sha256),
  CHECK (approval IS NULL OR (error IS NULL AND approved_at IS NOT NULL))
);
CREATE INDEX idx_game_file_versions_booking ON game_file_versions(booking_id);
`;
