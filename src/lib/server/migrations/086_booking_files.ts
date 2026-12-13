/**
 * Migration 086 — Files a family attached to a booking.
 *
 * The file itself lives in the tutors' Google Drive; this row is the claim.
 * A file claimed here is never deleted by the holding-folder cleanup, and the
 * central Drive sync moves it into the student's folder if the booking could
 * not (state 'claimed'). `file_id` is the primary key, so one upload can be
 * claimed by one booking only.
 *
 * `pending_bookings.held_files` keeps the receipts a held booking verified when
 * it was held (see claims.ts). The server alone writes it; the request body a
 * family sent is never read for it.
 */
export const sql = `
ALTER TABLE pending_bookings ADD COLUMN held_files TEXT;
CREATE TABLE booking_files (
  file_id    TEXT PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings_v2(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  state      TEXT NOT NULL DEFAULT 'claimed' CHECK (state IN ('claimed', 'moved', 'missing')),
  claimed_at TEXT NOT NULL,
  moved_at   TEXT
);
CREATE INDEX idx_booking_files_state ON booking_files(state);
CREATE INDEX idx_booking_files_booking ON booking_files(booking_id);
CREATE INDEX idx_booking_files_student ON booking_files(student_id);
`;
