// Shared setup for the backend tests (not a test file itself).
export const NOW = '2026-12-19T10:00:00.000Z';

/** Inserts tutor@example.com if missing, then a student "Test Student"; returns the student id. */
export function seedStudent(db, { grade, levels = [] }) {
  db.prepare("INSERT OR IGNORE INTO tutors (email, name, role, created_at) VALUES ('tutor@example.com', 'Test Tutor', 'tutor', ?)").run(NOW);
  const tutor = db.prepare("SELECT id FROM tutors WHERE email = 'tutor@example.com'").get();
  const r = db.prepare("INSERT INTO students (first_name, last_name, grade, levels, tutor_id, created_at) VALUES ('Test', 'Student', ?, ?, ?, ?)")
    .run(grade, JSON.stringify(levels), tutor.id, NOW);
  return Number(r.lastInsertRowid);
}

/** A calendar read with "זמין להוראה" 08:00–20:30 Israel time (winter) every day but Saturday, around the tests' dates. */
export const OPEN_CALENDAR = {
  busy: [], taggedBusy: [], failed: 0,
  windows: Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i)))
    .filter(d => d.getUTCDay() !== 6)
    .map(d => ({ start: new Date(d.getTime() + 6 * 3600_000).toISOString(), end: new Date(d.getTime() + 18.5 * 3600_000).toISOString() })),
};
