// Filing a lesson report: one transaction for the report, its tree events, the PDF bytes and three jobs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileReport, parseMarks, PDF_MAX_BYTES, REPORT_JOB_KINDS } from '../../../../frontend/lib/server/reports/file.ts';
import { reportExists, reportFormView } from '../../../../frontend/lib/server/reports/view.ts';
import { reportsWaiting } from '../../../../frontend/lib/server/prep/lessons.ts';
import { readStudentTree } from '../../../../frontend/lib/server/tree-store.ts';
import { sha256Hex } from '../../../../frontend/lib/server/drive/files.ts';
import { addBooking, count, DAY, HOUR, loopDb, now } from './loop-fixture.mjs';

const pdf = () => Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n');
const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

function setup() {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR, minutes: 90, topicKey: 'alg.mid' });
  const deps = { db: s.db, master: s.master, now: () => now };
  const file = (extra = {}) => fileReport(deps, { tutor: s.tutor, bookingId, pdf: pdf(), note: '', marks: [], ...extra });
  return { ...s, bookingId, deps, file };
}

const nothingWritten = db => {
  assert.equal(count(db, 'lesson_reports'), 0);
  assert.equal(count(db, 'tree_events'), 0);
  assert.equal(count(db, 'jobs'), 0);
  assert.equal(count(db, 'report_uploads'), 0);
};

test('a report saves marks as events and queues its jobs', () => {
  const { db, master, studentId, tutorId, file, bookingId } = setup();
  const bytes = pdf();
  const r = file({ pdf: bytes, note: '  עבדנו על משוואות  ', marks: [{ node: 'alg.mid', color: 'red' }, { node: 'alg.base.a', color: 'green' }] });
  assert.equal(r.kind, 'filed');
  const id = r.reportId;
  const tree = readStudentTree(db, studentId, master);
  assert.equal(tree.computed.topics['alg.mid'], 'red');
  assert.equal(tree.computed.skills['alg.base.a'].color, 'green');
  assert.equal(tree.events.length, 2);
  for (const e of tree.events) {
    assert.equal(e.source, 'report');
    assert.equal(e.ref, `report:${id}`);
    assert.equal(e.actorTutorId, tutorId);
    assert.equal(e.at, now.toISOString());
  }
  const row = db.prepare('SELECT * FROM lesson_reports WHERE id = ?').get(id);
  assert.equal(row.booking_id, bookingId);
  assert.equal(row.student_id, studentId);
  assert.equal(row.tutor_id, tutorId);
  assert.equal(row.note, 'עבדנו על משוואות');
  assert.equal(row.pdf_size, bytes.byteLength);
  assert.equal(row.pdf_sha256, sha256Hex(bytes));
  assert.equal(row.notes_file_id, null);
  const up = db.prepare('SELECT bytes FROM report_uploads WHERE report_id = ?').get(id);
  assert.deepEqual(Buffer.from(up.bytes), bytes);
  const jobs = db.prepare('SELECT kind, key, state, student_id, payload FROM jobs ORDER BY id').all();
  assert.deepEqual(jobs.map(j => j.key), [`report:${id}:notes`, `report:${id}:games`, `report:${id}:homework`, `report:${id}:cards`]);
  assert.deepEqual(jobs.map(j => j.kind), [...REPORT_JOB_KINDS]);
  for (const j of jobs) {
    assert.equal(j.state, 'queued');
    assert.equal(j.student_id, studentId);
    assert.deepEqual(JSON.parse(j.payload), { reportId: id });
  }
  assert.equal(reportExists(db, bookingId), true);
});

test('a second report for the same lesson is refused and writes nothing', () => {
  const { db, file } = setup();
  assert.equal(file({ marks: [{ node: 'alg.mid', color: 'red' }] }).kind, 'filed');
  const events = count(db, 'tree_events'), jobs = count(db, 'jobs');
  assert.deepEqual(file({ marks: [{ node: 'alg.base', color: 'green' }] }), { kind: 'refused', code: 'already' });
  assert.equal(count(db, 'tree_events'), events);
  assert.equal(count(db, 'jobs'), jobs);
  assert.equal(count(db, 'lesson_reports'), 1);
  assert.equal(count(db, 'report_uploads'), 1);
});

test('marks outside the student\'s scope or the master are refused', () => {
  const { db, file } = setup();
  const cases = [
    parseMarks(JSON.stringify([{ node: 'hs.four', color: 'red' }])),
    parseMarks(JSON.stringify([{ node: 'hs.four.a', color: 'red' }])),
    parseMarks(JSON.stringify([{ node: 'nope', color: 'red' }])),
    parseMarks(JSON.stringify([{ node: 'alg.mid', color: 'red' }, { node: 'alg.mid', color: 'green' }])),
    parseMarks(JSON.stringify([{ node: 'alg.mid', color: 'gray' }])),
    parseMarks(JSON.stringify(Array.from({ length: 61 }, (_, i) => ({ node: `n${i}`, color: 'red' })))),
    parseMarks('not json'),
    parseMarks(JSON.stringify({ node: 'alg.mid', color: 'red' })),
    parseMarks(JSON.stringify([{ node: 'alg.mid' }])),
    parseMarks(undefined),
  ];
  for (const marks of cases) {
    assert.deepEqual(file({ marks }), { kind: 'invalid', errors: ['marks'] });
  }
  nothingWritten(db);
});

test('marks are read from the form as JSON', () => {
  assert.deepEqual(parseMarks('[]'), []);
  assert.deepEqual(parseMarks('[{"node":"alg.mid","color":"yellow"}]'), [{ node: 'alg.mid', color: 'yellow' }]);
  assert.equal(parseMarks(JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ node: `n${i}`, color: 'red' })))).length, 60);
});

test('a file that is not a PDF is refused', () => {
  const { db, file } = setup();
  assert.deepEqual(file({ pdf: png() }), { kind: 'invalid', errors: ['pdf-type'] });
  assert.deepEqual(file({ pdf: null }), { kind: 'invalid', errors: ['pdf-missing'] });
  assert.deepEqual(file({ pdf: new Uint8Array(0) }), { kind: 'invalid', errors: ['pdf-missing'] });
  const big = Buffer.alloc(PDF_MAX_BYTES + 1);
  big.write('%PDF-');
  assert.deepEqual(file({ pdf: big }), { kind: 'invalid', errors: ['pdf-size'] });
  assert.deepEqual(file({ pdf: png(), note: 'x'.repeat(1001), marks: null }), { kind: 'invalid', errors: ['pdf-type', 'note', 'marks'] });
  nothingWritten(db);
});

test('only the lesson\'s tutor or the owner can file', () => {
  const { db, file, other, owner } = setup();
  assert.deepEqual(file({ tutor: other }), { kind: 'refused', code: 'forbidden' });
  nothingWritten(db);
  const r = file({ tutor: owner });
  assert.equal(r.kind, 'filed');
  assert.equal(db.prepare('SELECT tutor_id FROM lesson_reports').get().tutor_id, owner.id);
  assert.deepEqual(fileReport({ db, master: setup().master, now: () => now }, { tutor: owner, bookingId: 999, pdf: pdf(), note: '', marks: [] }),
    { kind: 'refused', code: 'not-found' });
});

test('a lesson must have started and not be cancelled', () => {
  const { db, deps, tutor, studentId, tutorId } = setup();
  const later = addBooking(db, { studentId, tutorId, startMs: HOUR });
  const cancelled = addBooking(db, { studentId, tutorId, startMs: -2 * DAY, status: 'cancelled' });
  const go = bookingId => fileReport(deps, { tutor, bookingId, pdf: pdf(), note: '', marks: [] });
  assert.deepEqual(go(later), { kind: 'refused', code: 'not-started' });
  assert.deepEqual(go(cancelled), { kind: 'refused', code: 'cancelled' });
  nothingWritten(db);
});

test('a report with no marks and a note is fine', () => {
  const { db, file } = setup();
  assert.deepEqual(file({ note: 'א'.repeat(1001) }), { kind: 'invalid', errors: ['note'] });
  assert.deepEqual(file({ note: `  ${'א'.repeat(1000)}  ` }).kind, 'filed');
  assert.equal(count(db, 'tree_events'), 0);
  assert.equal(count(db, 'jobs'), 4);
});

test('the form view lists in-scope topics with their colors', () => {
  const { db, master, tutor, other, owner, bookingId, file } = setup();
  const v = reportFormView(db, master, tutor, bookingId);
  assert.equal(v.bookingId, bookingId);
  assert.equal(v.studentName, 'Test Student');
  assert.equal(v.firstName, 'Test');
  assert.equal(v.minutes, 90);
  assert.equal(v.topic, 'alg.mid');
  assert.equal(v.preselect, 'alg.mid');
  assert.equal(v.filed, null);
  const topics = v.strands.flatMap(s => s.topics);
  const base = topics.find(t => t.key === 'alg.base');
  assert.equal(base.color, 'white');
  assert.deepEqual(base.skills, [{ key: 'alg.base.a', title: 'alg.base.a', color: 'white' }, { key: 'alg.base.b', title: 'alg.base.b', color: 'white' }]);
  assert.equal(topics.find(t => t.key === 'hs.four'), undefined);
  assert.equal(topics.find(t => t.key === 'alg.top'), undefined);
  // grade 8: functions has only grade-10 topics, so it is left out.
  assert.deepEqual(v.strands.map(s => s.title), ['מספרים ופעולות', 'אלגברה', 'גאומטריה וטריגונומטריה', 'הסתברות וסטטיסטיקה']);
  assert.deepEqual(v.strands[1].topics.map(t => t.key), ['alg.mid', 'alg.base']);
  assert.equal(reportFormView(db, master, other, bookingId), 'forbidden');
  assert.equal(reportFormView(db, master, tutor, 999), 'not-found');
  assert.notEqual(reportFormView(db, master, owner, bookingId), 'forbidden');

  const r = file({ note: 'שברים', marks: [{ node: 'alg.base', color: 'yellow' }] });
  const after = reportFormView(db, master, tutor, bookingId);
  assert.deepEqual(after.filed, { reportId: r.reportId, note: 'שברים', notes: 'waiting' });
  assert.equal(after.strands.flatMap(s => s.topics).find(t => t.key === 'alg.base').color, 'yellow');
  db.prepare("UPDATE jobs SET state = 'failed' WHERE key = ?").run(`report:${r.reportId}:notes`);
  assert.equal(reportFormView(db, master, tutor, bookingId).filed.notes, 'failed');
});

test('reports waiting lists unreported lessons from the last 30 days', () => {
  const { db, master, tutor, studentId, tutorId, otherId, deps } = setup();
  // setup()'s lesson started an hour ago and runs 90 minutes: not ended, so not waiting yet.
  const old = addBooking(db, { studentId, tutorId, startMs: -31 * DAY });
  const reported = addBooking(db, { studentId, tutorId, startMs: -2 * DAY });
  const yesterday = addBooking(db, { studentId, tutorId, startMs: -DAY });
  const lastWeek = addBooking(db, { studentId, tutorId, startMs: -7 * DAY });
  addBooking(db, { studentId, tutorId, startMs: -3 * DAY, status: 'cancelled' });
  addBooking(db, { studentId, tutorId: otherId, startMs: -DAY - HOUR * 3 });
  assert.equal(fileReport(deps, { tutor, bookingId: reported, pdf: pdf(), note: '', marks: [] }).kind, 'filed');
  const rows = reportsWaiting(db, master, tutorId, now);
  assert.deepEqual(rows.map(r => r.bookingId), [lastWeek, yesterday]);
  assert.equal(rows[0].studentName, 'Test Student');
  assert.equal(rows[0].topic, 'alg.mid');
  void old;
});
