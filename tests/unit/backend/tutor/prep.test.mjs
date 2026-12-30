// The lesson card: scope labels, the lesson topic, upcoming lessons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeLabel, levelsLabel, scopeLabel } from '../../../../frontend/lib/tree/scope-label.ts';
import { lessonTopic } from '../../../../frontend/lib/server/prep/topic.ts';
import { upcomingLessons } from '../../../../frontend/lib/server/prep/lessons.ts';
import { fixture } from '../tree-fixture.mjs';
import { NOW } from '../helpers.mjs';
import { addBooking, addStudent, DAY, HOUR, loopDb, now } from './loop-fixture.mjs';

test('scope labels read as the tutor says them', () => {
  assert.equal(gradeLabel(1), 'א׳');
  assert.equal(gradeLabel(8), 'ח׳');
  assert.equal(gradeLabel(10), 'י׳');
  assert.equal(gradeLabel(11), 'י״א');
  assert.equal(gradeLabel(12), 'י״ב');
  assert.equal(levelsLabel([]), '');
  assert.equal(levelsLabel([5]), '5 יח״ל');
  assert.equal(levelsLabel([5, 4]), '4 או 5 יח״ל');
  assert.equal(levelsLabel([3, 4, 5]), 'רמה עוד לא ידועה');
  assert.equal(scopeLabel({ grade: 8, levels: [] }), 'כיתה ח׳');
  assert.equal(scopeLabel({ grade: 11, levels: [5] }), 'כיתה י״א, 5 יח״ל');
  assert.equal(scopeLabel({ grade: 10, levels: [] }), 'כיתה י׳');
});

test('a lesson topic is the title, the family words, or nothing', () => {
  const master = fixture();
  assert.equal(lessonTopic(master, { topicKey: 'alg.mid', topicOther: null }), 'alg.mid');
  assert.equal(lessonTopic(master, { topicKey: null, topicOther: 'בגרות' }), 'בגרות');
  assert.equal(lessonTopic(master, { topicKey: null, topicOther: null }), '');
});

test('upcoming lessons are the tutor\'s own, soonest first', async () => {
  const { db, master, studentId, tutorId, otherId } = loopDb();
  const otherStudent = addStudent(db, master, { tutorId: otherId, firstName: 'Other', lastName: 'Kid' });
  const later = addBooking(db, { studentId, tutorId, startMs: 2 * DAY });
  const soon = addBooking(db, { studentId, tutorId, startMs: DAY });
  addBooking(db, { studentId, tutorId, startMs: -DAY });
  addBooking(db, { studentId: otherStudent, tutorId: otherId, startMs: DAY });
  addBooking(db, { studentId, tutorId, startMs: 3 * DAY, status: 'cancelled' });
  const running = addBooking(db, { studentId, tutorId, startMs: -HOUR / 2 });

  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES (?, 'd1', 'x', ?)").run(`students/s${studentId}/lessons/b${soon}/family-files`, NOW);
  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES ('inbox/booking-files', 'd2', 'y', ?)").run(NOW);
  const file = (folder, name, kind, trashed = null) => Number(db.prepare(`INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, student_id, created_at, trashed_at)
    VALUES (?, ?, ?, ?, 'application/pdf', 10, 'h', ?, ?, ?)`).run(`g-${name}`, folder, name, kind, studentId, NOW, trashed).lastInsertRowid);
  const kept = file(`students/s${studentId}/lessons/b${soon}/family-files`, 'page.pdf', 'family-file');
  file(`students/s${studentId}/lessons/b${soon}/family-files`, 'old.pdf', 'family-file', NOW);
  file('inbox/booking-files', 'inbox.pdf', 'family-file');

  const cards = upcomingLessons(db, master, tutorId, now);
  assert.deepEqual(cards.map(c => c.bookingId), [running, soon, later]);
  const card = cards[1];
  assert.equal(card.studentName, 'Test Student');
  assert.equal(card.studentId, studentId);
  assert.equal(card.minutes, 90);
  assert.equal(card.topic, 'alg.mid');
  assert.equal(card.start, new Date(now.getTime() + DAY).toISOString());
  assert.deepEqual(card.files, [{ id: kept, name: 'page.pdf', size: 10 }]);
  assert.deepEqual(cards[2].files, []);
});
