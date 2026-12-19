// Shared setup for the cron tests (not a test file itself).
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { insertBooking } from '../../../../frontend/lib/server/booking/store.ts';
import { seedStudent, NOW } from '../helpers.mjs';

export { NOW };
export const now = new Date(NOW);
export const HOUR = 3_600_000;

export function freshDb() {
  return openDatabase(':memory:');
}

/** A booked lesson for a new student, starting `hoursAhead` from NOW. */
export function lesson(db, hoursAhead, { minutes = 90, mode = 'online', email = 'family@example.com' } = {}) {
  const studentId = seedStudent(db, { grade: 8 });
  const tutorId = db.prepare("SELECT id FROM tutors WHERE email = 'tutor@example.com'").get().id;
  const start = new Date(now.getTime() + hoursAhead * HOUR);
  const end = new Date(start.getTime() + minutes * 60_000);
  const { bookingId } = insertBooking(db, {
    studentId, tutorId, start: start.toISOString(), end: end.toISOString(), minutes, mode,
    topicKey: null, topicOther: null, note: '', phone: '0500000000', contactEmail: email,
  }, now);
  return bookingId;
}

export function recordingMailer() {
  const sent = [];
  return { sent, mailer: { async send(m) { sent.push(m); } } };
}

export const throwingMailer = { async send() { throw new Error('smtp refused family@example.com'); } };

export function addTutor(db, email, role, active = 1) {
  db.prepare('INSERT INTO tutors (email, name, role, active, created_at) VALUES (?, ?, ?, ?, ?)').run(email, 'Dana Testname', role, active, NOW);
}
