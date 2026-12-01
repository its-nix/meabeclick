/**
 * One delivery intent per reported lesson (native-learning/delivery.ts).
 *
 * The tutor's report confirmation records which of the lesson's existing
 * student-audience materials (homework Doc, games file) should reach the
 * student. The report itself lives in lesson_reports and never depends on
 * this row: a failed delivery is retried from here without re-filing.
 *
 * materials: JSON array of {materialId, kind, title}, only ids of
 * audience='student' rows. status 'disabled' means the owner gate
 * (NATIVE_STUDENT_DELIVERY_ENABLED) was off, so nothing was written.
 */
export const sql = `
CREATE TABLE lesson_deliveries (
 booking_id INTEGER PRIMARY KEY REFERENCES bookings_v2(id),
 report_id INTEGER REFERENCES lesson_reports(id),
 materials TEXT NOT NULL,
 release_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK (status IN ('pending','applied','failed','disabled')),
 last_error TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 applied_at TEXT
);
`;
