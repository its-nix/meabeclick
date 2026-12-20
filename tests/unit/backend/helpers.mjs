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
