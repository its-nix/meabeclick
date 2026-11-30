/**
 * Migration 055 — Booking questionnaire (learner intake) & per-booking snapshots.
 *
 * `learner_intake` holds the latest family-reported learning context per student,
 * reused across future bookings so returning families only fill missing or changed
 * details. `booking_intake_snapshots` freezes what was known at each booking so
 * later updates never rewrite history.
 */
export const sql = `
CREATE TABLE learner_intake (
  student_id         INTEGER PRIMARY KEY REFERENCES students_v2(id) ON DELETE CASCADE,
  grade              TEXT,
  bagrut_units       INTEGER CHECK (bagrut_units IS NULL OR bagrut_units IN (3, 4, 5)),
  school_topics      TEXT,
  difficulties       TEXT,
  goals              TEXT,
  upcoming_exam_date TEXT,
  upcoming_exam_note TEXT,
  material_links     TEXT NOT NULL DEFAULT '[]',
  updated_at         TEXT NOT NULL
);

CREATE TABLE booking_intake_snapshots (
  booking_id  INTEGER PRIMARY KEY REFERENCES bookings_v2(id) ON DELETE CASCADE,
  student_id  INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
  intake_json TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_booking_intake_snapshots_student
  ON booking_intake_snapshots(student_id, created_at DESC);
`;
