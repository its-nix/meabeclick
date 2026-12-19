// The student's tree as the page shows it: colors, where each color came from, the level filter and the history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordTreeEvents } from '../../../../frontend/lib/server/tree-store.ts';
import { studentTreeView, treeHistory } from '../../../../frontend/lib/server/views/tree.ts';
import { topicGrades } from '../../../../frontend/lib/tree/student-view.ts';
import { familyDay } from '../../../../frontend/lib/when.ts';
import { addBooking, DAY, HOUR, iso, loopDb } from '../tutor/loop-fixture.mjs';

const addReport = (db, { bookingId, studentId, tutorId, note = '', notesFileId = null }) => Number(db.prepare(
  `INSERT INTO lesson_reports (booking_id, student_id, tutor_id, note, pdf_size, pdf_sha256, notes_file_id, created_at)
   VALUES (?, ?, ?, ?, 1, 'x', ?, ?)`).run(bookingId, studentId, tutorId, note, notesFileId, iso(0)).lastInsertRowid);
const mark = (s, nodeKey, color, extra) => recordTreeEvents(s.db, s.studentId, s.master, [{
  nodeKey, color, source: 'report', actorTutorId: s.tutorId, ref: null, at: iso(0), ...extra,
}])[0];
const skillOf = (view, key) => Object.values(view.topics).flatMap(t => t.skills).find(s => s.key === key);

test('a report mark colors the topic and names the lesson', () => {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -2 * DAY });
  const reportId = addReport(s.db, { bookingId, studentId: s.studentId, tutorId: s.tutorId });
  mark(s, 'alg.mid', 'red', { ref: `report:${reportId}` });
  const view = studentTreeView(s.db, s.master, s.studentId);
  assert.equal(view.topics['alg.mid'].color, 'red');
  assert.equal(skillOf(view, 'alg.mid.a').origin, `מהשיעור ב${familyDay(iso(-2 * DAY))}`);
  assert.equal(view.topics['alg.base'].hint, true);
  assert.equal(view.topics['alg.mid'].hint, false);
  assert.equal(skillOf(view, 'alg.base.a').origin, 'לפי הכיתה');
  assert.equal(skillOf(view, 'alg.top.a').color, 'gray');
  assert.equal(skillOf(view, 'alg.top.a').origin, 'עוד לא בתכנית');
  assert.equal(view.firstName, 'Test');
  assert.equal(view.scope, 'כיתה ח׳');
});

test('an override names its tutor, a spread names its topic', () => {
  const s = loopDb({ grade: 9 });
  mark(s, 'alg.top', 'green', { source: 'override' });
  const view = studentTreeView(s.db, s.master, s.studentId);
  assert.equal(skillOf(view, 'alg.top.a').origin, `סימון של Test Tutor ב${familyDay(iso(0))}`);
  assert.equal(skillOf(view, 'alg.mid.a').origin, 'ירוק כי הנושא alg.top הובן');
});

test('a homework mark and an import say where they came from', () => {
  const s = loopDb();
  mark(s, 'alg.mid.a', 'green', { source: 'homework', ref: 'homework:1:q1' });
  mark(s, 'geo.only.a', 'yellow', { source: 'import', actorTutorId: null });
  const view = studentTreeView(s.db, s.master, s.studentId);
  assert.equal(skillOf(view, 'alg.mid.a').origin, `מבדיקת שיעורי הבית ב${familyDay(iso(0))}`);
  assert.equal(skillOf(view, 'geo.only.a').origin, 'מהמעקב שלנו לפני האתר החדש');
});

test('a game result shows its score', () => {
  const s = loopDb();
  s.db.exec('PRAGMA foreign_keys = OFF');
  const resultId = Number(s.db.prepare("INSERT INTO game_results (assignment_id, play_id, correct, total, passed, at) VALUES (999, 999, 9, 10, 1, ?)")
    .run(iso(0)).lastInsertRowid);
  s.db.exec('PRAGMA foreign_keys = ON');
  mark(s, 'alg.mid.a', 'green', { source: 'game', actorTutorId: null, ref: `game-result:${resultId}` });
  mark(s, 'geo.only.a', 'green', { source: 'game', actorTutorId: null, ref: 'game-result:4242' });
  const view = studentTreeView(s.db, s.master, s.studentId);
  assert.equal(skillOf(view, 'alg.mid.a').origin, 'ממשחק תרגול, 9 מתוך 10');
  assert.equal(skillOf(view, 'geo.only.a').origin, 'ממשחק תרגול');
});

test('the view follows the student\'s level', () => {
  const s = loopDb({ grade: 11, levels: [4] });
  const view = studentTreeView(s.db, s.master, s.studentId);
  assert.equal(view.topics['hs.five'], undefined);
  assert.deepEqual(view.topics['hs.four'].skills.map(k => k.key), ['hs.four.a']);
  assert.equal(view.topics['hs.four'].grades, 'כיתה י׳');
  assert.ok(view.strands.length > 0);
  for (const strand of view.strands) assert.ok(strand.layout.nodes.length > 0, strand.key);
});

test('the view opens on the student\'s grade', () => {
  const s = loopDb({ grade: 8 });
  const view = studentTreeView(s.db, s.master, s.studentId);
  const strand = view.strands.find(x => x.key === view.initialStrand);
  assert.ok(strand && strand.focus);
  const node = strand.layout.nodes.find(n => n.id === strand.focus);
  const g = topicGrades(s.master.topics.find(t => t.key === node.topicKey), { grade: 8, levels: [] });
  assert.ok(g.from <= 8 && 8 <= g.to);
  assert.equal(view.topics['alg.top'].places, 2);
});

test('history lists events newest first with their source', () => {
  const s = loopDb();
  recordTreeEvents(s.db, s.studentId, s.master, [{ nodeKey: 'alg.mid', color: 'green', source: 'override', actorTutorId: s.tutorId, ref: null, at: iso(-HOUR) }]);
  recordTreeEvents(s.db, s.studentId, s.master, [{ nodeKey: 'alg.base.a', color: 'red', source: 'report', actorTutorId: s.tutorId, ref: 'report:1', at: iso(0) }]);
  const rows = treeHistory(s.db, s.master, s.studentId);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].source, 'דיווח שיעור');
  assert.equal(rows[0].node, 'alg.base.a');
  assert.match(rows[0].date, /^\d\d\/\d\d\/\d{4}$/);
  assert.equal(rows[1].source, 'סימון ידני: Test Tutor');
  assert.equal(rows[1].node, '🪜 alg.mid');
  assert.equal(treeHistory(s.db, s.master, s.studentId, 1).length, 1);
});

test('no tree, no view', () => {
  const s = loopDb();
  assert.equal(studentTreeView(s.db, s.master, 9999), null);
});
