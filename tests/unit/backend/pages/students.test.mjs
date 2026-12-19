// Which students a tutor sees, the dashboard's student search, and a tutor's manual color override.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSeeStudent, cancellableLessons, overrideNode, tutorStudents } from '../../../../frontend/lib/server/views/students.ts';
import { activeTutorById, addTutor } from '../../../../frontend/lib/server/accounts.ts';
import { addBooking, addStudent, count, DAY, HOUR, iso, loopDb, now } from '../tutor/loop-fixture.mjs';
import { NOW } from '../helpers.mjs';

test('a tutor sees the students they teach or have booked', () => {
  const s = loopDb();
  const fourth = activeTutorById(s.db, addTutor(s.db, { email: 'fourth@example.com', name: 'Fourth Tutor', role: 'tutor' }, NOW));
  assert.equal(canSeeStudent(s.db, s.tutor, s.studentId), true);
  assert.equal(canSeeStudent(s.db, s.other, s.studentId), false);
  addBooking(s.db, { studentId: s.studentId, tutorId: s.otherId, startMs: DAY });
  assert.equal(canSeeStudent(s.db, s.other, s.studentId), true);
  assert.equal(canSeeStudent(s.db, fourth, s.studentId), false);
  assert.deepEqual(tutorStudents(s.db, fourth, '', now), []);
  const second = addStudent(s.db, s.master, { tutorId: s.otherId, firstName: 'Other', lastName: 'Kid' });
  assert.equal(canSeeStudent(s.db, s.owner, second), true);
  assert.deepEqual(tutorStudents(s.db, s.owner, '', now).map(r => r.id).sort(), [s.studentId, second].sort());
  assert.deepEqual(tutorStudents(s.db, s.tutor, '', now).map(r => r.id), [s.studentId]);
});

test('search matches part of a name or an email', () => {
  const s = loopDb();
  const dana = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Dana', lastName: 'Levi', payerEmail: 'dana.parent@example.com' });
  const noa = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Noa', lastName: 'Cohen' });
  const ids = q => tutorStudents(s.db, s.tutor, q, now).map(r => r.id);
  assert.deepEqual(ids('lev'), [dana]);
  assert.deepEqual(ids('  DANA.PARENT '), [dana]);
  assert.deepEqual(ids(''), [dana, noa, s.studentId]);
  assert.deepEqual(ids('zzz'), []);
  const row = tutorStudents(s.db, s.tutor, 'lev', now)[0];
  assert.equal(row.name, 'Dana Levi');
  assert.equal(row.scope, 'כיתה ח׳');
});

test('the next lesson is the soonest one not ended', () => {
  const s = loopDb();
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -3 * HOUR });
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 3 * DAY });
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY, status: 'cancelled' });
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 2 * DAY });
  assert.equal(tutorStudents(s.db, s.tutor, '', now)[0].nextLesson, iso(2 * DAY));
  const t = loopDb();
  assert.equal(tutorStudents(t.db, t.tutor, '', now)[0].nextLesson, null);
});

const events = s => s.db.prepare('SELECT * FROM tree_events ORDER BY id DESC').all();

test('an override writes one event with the tutor as actor', () => {
  const s = loopDb();
  assert.equal(overrideNode(s.db, s.master, s.tutor, { studentId: s.studentId, node: 'alg.mid', color: 'green' }, now), 'saved');
  const [e] = events(s);
  assert.equal(count(s.db, 'tree_events'), 1);
  assert.equal(e.source, 'override');
  assert.equal(e.actor_tutor_id, s.tutorId);
  assert.equal(e.color, 'green');
  assert.equal(e.ref, null);
  assert.equal(e.at, NOW);
});

test('an override by a tutor who does not teach the student writes nothing', () => {
  const s = loopDb();
  assert.equal(overrideNode(s.db, s.master, s.other, { studentId: s.studentId, node: 'alg.mid', color: 'green' }, now), 'forbidden');
  assert.equal(count(s.db, 'tree_events'), 0);
  assert.equal(overrideNode(s.db, s.master, s.owner, { studentId: s.studentId, node: 'alg.mid', color: 'white' }, now), 'saved');
});

test('gray and unknown nodes are refused', () => {
  const s = loopDb();
  for (const a of [{ node: 'alg.mid', color: 'gray' }, { node: 'gone.key', color: 'green' }, { node: 7, color: 'green' }, { node: 'alg.mid', color: null }]) {
    assert.equal(overrideNode(s.db, s.master, s.tutor, { studentId: s.studentId, ...a }, now), 'invalid', JSON.stringify(a));
  }
  assert.equal(count(s.db, 'tree_events'), 0);
  assert.equal(overrideNode(s.db, s.master, s.tutor, { studentId: 9999, node: 'alg.mid', color: 'green' }, now), 'not-found');
});

test('the lessons a tutor may cancel are today\'s and later, not taught', () => {
  // NOW is 12:00 in Israel: a lesson that started an hour ago is still today's.
  const s = loopDb();
  const earlier = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR });
  const later = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -DAY });
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 2 * DAY, status: 'cancelled' });
  const reported = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -2 * HOUR });
  s.db.prepare("INSERT INTO lesson_reports (booking_id, student_id, tutor_id, pdf_size, pdf_sha256, created_at) VALUES (?, ?, ?, 10, 'x', ?)")
    .run(reported, s.studentId, s.tutorId, iso(0));
  const others = addBooking(s.db, { studentId: s.studentId, tutorId: s.otherId, startMs: 3 * DAY });
  assert.deepEqual(cancellableLessons(s.db, s.tutor, s.studentId, now).map(l => l.bookingId), [earlier, later]);
  assert.deepEqual(cancellableLessons(s.db, s.other, s.studentId, now).map(l => l.bookingId), [others]);
  assert.deepEqual(cancellableLessons(s.db, s.owner, s.studentId, now).map(l => l.bookingId), [earlier, later, others]);
  const row = cancellableLessons(s.db, s.tutor, s.studentId, now)[1];
  assert.deepEqual(row, { bookingId: later, start: iso(DAY), minutes: 90 });
});
