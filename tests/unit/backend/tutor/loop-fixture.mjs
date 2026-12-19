// Shared setup for the tutor-loop tests (not a test file itself): three tutors, one student with a tree, bookings.
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { activeTutorById, addTutor, createStudent } from '../../../../frontend/lib/server/accounts.ts';
import { fixture } from '../tree-fixture.mjs';
import { NOW } from '../helpers.mjs';

export const now = new Date(NOW);
export const HOUR = 3_600_000, DAY = 24 * HOUR;
export const iso = ms => new Date(now.getTime() + ms).toISOString();
export const count = (db, table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

/** tutor@ teaches "Test Student" (grade 8 unless told); other@ is another tutor; owner@ is the owner. */
export function loopDb({ grade = 8, levels = [], master = fixture(), db = openDatabase(':memory:') } = {}) {
  const tutorId = addTutor(db, { email: 'tutor@example.com', name: 'Test Tutor', role: 'tutor' }, NOW);
  const otherId = addTutor(db, { email: 'other@example.com', name: 'Other Tutor', role: 'tutor' }, NOW);
  const ownerId = addTutor(db, { email: 'owner@example.com', name: 'Owner Tutor', role: 'owner' }, NOW);
  const studentId = addStudent(db, master, { tutorId, grade, levels });
  return {
    db, master, tutorId, otherId, ownerId, studentId,
    tutor: activeTutorById(db, tutorId), other: activeTutorById(db, otherId), owner: activeTutorById(db, ownerId),
  };
}

let n = 0;
export function addStudent(db, master, { tutorId, grade = 8, levels = [], firstName = 'Test', lastName = 'Student', payerEmail }) {
  return createStudent(db, { firstName, lastName, grade, levels, tutorId, payerEmail: payerEmail ?? `parent${++n}@example.com` }, master, NOW);
}

/** A booking row written directly, as plan 3b's insertBooking leaves it. start is ms from now. */
export function addBooking(db, { studentId, tutorId, startMs = -HOUR, minutes = 90, status = 'booked', topicKey = 'alg.mid', topicOther = null,
  note = '', phone = '050-123-4567', contactEmail }) {
  const email = contactEmail ?? db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(studentId).email;
  const start = iso(startMs), end = iso(startMs + minutes * 60_000);
  const r = db.prepare(`INSERT INTO bookings (student_id, tutor_id, start, "end", minutes, mode, topic_key, topic_other, note, phone, contact_email, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'online', ?, ?, ?, ?, ?, ?, ?)`).run(studentId, tutorId, start, end, minutes, topicKey, topicOther, note, phone, email, status, NOW);
  return Number(r.lastInsertRowid);
}
