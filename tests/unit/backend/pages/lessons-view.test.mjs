// The שיעורים tab: upcoming and past lessons, with their notes and the lesson PDF once it is in Drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyLessons } from '../../../../frontend/lib/server/views/lessons.ts';
import { addBooking, DAY, iso, loopDb, now } from '../tutor/loop-fixture.mjs';

const addReport = (db, { bookingId, studentId, tutorId, note = '', notesFileId = null }) => Number(db.prepare(
  `INSERT INTO lesson_reports (booking_id, student_id, tutor_id, note, pdf_size, pdf_sha256, notes_file_id, created_at)
   VALUES (?, ?, ?, ?, 1, 'x', ?, ?)`).run(bookingId, studentId, tutorId, note, notesFileId, iso(0)).lastInsertRowid);

test('lessons split into upcoming and past', () => {
  const s = loopDb();
  const reported = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -5 * DAY });
  const unreported = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -2 * DAY, topicKey: null, topicOther: 'שברים' });
  const future = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 2 * DAY });
  const cancelled = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 3 * DAY, status: 'cancelled' });
  s.db.exec('PRAGMA foreign_keys = OFF');
  addReport(s.db, { bookingId: reported, studentId: s.studentId, tutorId: s.tutorId, note: 'עבדנו על משוואות', notesFileId: 77 });
  s.db.exec('PRAGMA foreign_keys = ON');
  const { upcoming, past } = familyLessons(s.db, s.master, s.studentId, now);
  assert.deepEqual(upcoming.map(l => l.bookingId), [future]);
  assert.equal(upcoming[0].tutorName, 'Test Tutor');
  assert.equal(upcoming[0].topic, 'alg.mid');
  assert.equal(upcoming[0].minutes, 90);
  assert.deepEqual(past.map(l => l.bookingId), [unreported, reported]);
  assert.equal(past[0].report, null);
  assert.equal(past[0].topic, 'שברים');
  assert.deepEqual(past[1].report, { note: 'עבדנו על משוואות', notesFileId: 77 });
  assert.ok(![...upcoming, ...past].some(l => l.bookingId === cancelled));
});

test('a report whose PDF is still uploading has no file yet', () => {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -DAY });
  addReport(s.db, { bookingId, studentId: s.studentId, tutorId: s.tutorId, note: 'x' });
  const { past } = familyLessons(s.db, s.master, s.studentId, now);
  assert.equal(past[0].report.notesFileId, null);
});

test('a lesson under way is still upcoming', () => {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -30 * 60_000 });
  assert.deepEqual(familyLessons(s.db, s.master, s.studentId, now).upcoming.map(l => l.bookingId), [bookingId]);
});
