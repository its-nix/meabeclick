// The lesson agent's events: what they hold, when they are given out, and who may ask.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorker, DONE_FILE } from '../../../server/lesson-agent/worker/worker.mjs';
import { insertBooking } from '../../../frontend/lib/server/booking/store.ts';
import { endAgentEvent, lessonState, nextAgentEvent, prepareAgain, queueAgentEvent } from '../../../frontend/lib/server/agent/events.ts';
import { createAgentHandlers } from '../../../frontend/lib/server/agent/handlers.ts';
import { setUpRoot } from '../../../frontend/lib/server/drive/folders.ts';
import { ensureFolders } from '../../../frontend/lib/server/drive/folders.ts';
import { lessonFolders, studentFolders } from '../../../frontend/lib/server/drive/layout.ts';
import { storeFile } from '../../../frontend/lib/server/drive/files.ts';
import { fileReport } from '../../../frontend/lib/server/reports/file.ts';
import { reviewList } from '../../../frontend/lib/server/review/list.ts';
import { fakeDrive } from './drive-fake.mjs';
import { approvedHomework } from './practice/setup.mjs';
import { addBooking, addStudent, count, DAY, HOUR, loopDb, now } from './tutor/loop-fixture.mjs';

const ON = { LESSON_AGENT_KEY: 'k'.repeat(40) };
const later = ms => new Date(now.getTime() + ms);
const pdf = Buffer.from('%PDF-1.7\n');
const give = (s, at = now) => nextAgentEvent(s.db, s.master, at);
const report = (s, bookingId, note, marks = [], env = ON) =>
  fileReport({ db: s.db, master: s.master, now: () => now, env }, { tutor: s.tutor, bookingId, pdf, note, marks }).reportId;

test('without the key nothing is queued', () => {
  const s = loopDb();
  queueAgentEvent(s.db, 'booked', addBooking(s.db, { ...s, startMs: DAY }), now, {});
  assert.equal(count(s.db, 'agent_events'), 0);
});

test('a booked event holds the whole picture and no contact or payment', () => {
  const s = loopDb();
  const old = addBooking(s.db, { ...s, startMs: -9 * DAY }), last = addBooking(s.db, { ...s, startMs: -2 * DAY });
  report(s, last, 'second', [], {});
  report(s, old, 'first', [{ node: 'alg.mid', color: 'red' }], {});
  addBooking(s.db, { ...s, startMs: 3 * DAY, status: 'cancelled' });
  const after = addBooking(s.db, { ...s, startMs: 5 * DAY });
  const { bookingId } = insertBooking(s.db, {
    studentId: s.studentId, tutorId: s.tutorId, start: later(DAY).toISOString(), end: later(DAY + 45 * 60_000).toISOString(), minutes: 45,
    mode: 'online', topicKey: 'alg.mid', topicOther: null, note: 'a test soon', phone: '050-765-4321', contactEmail: 'secret-parent@example.com',
  }, now);
  queueAgentEvent(s.db, 'booked', bookingId, now, ON);
  const e = give(s);
  assert.equal(e.event, 'booked');
  assert.equal(e.eventId, `booked:b${bookingId}`);
  assert.deepEqual(e.student, { id: s.studentId, name: 'Test Student', level: 'כיתה ח׳' });
  assert.deepEqual([e.lesson.id, e.lesson.date, e.lesson.start, e.lesson.minutes, e.lesson.familyNote], [bookingId, '2026-12-20', '12:00', 45, 'a test soon']);
  assert.deepEqual(e.reports.map(r => [r.lessonId, r.note]), [[old, 'first'], [last, 'second']]);
  assert.equal(e.reports[0].marks[0].color, 'red');
  assert.deepEqual(e.upcoming.map(u => u.id), [after]);
  assert.ok(e.map.red.length > 0);
  assert.doesNotMatch(JSON.stringify(e), /050|example\.com|agorot|charge|owed|phone|email/i);
});

test('the agent hears what a marked homework question asked, not only its id', async () => {
  const s = await approvedHomework();
  s.db.prepare("INSERT INTO homework_marks (assignment_id, question_id, mark, comment, tutor_id, at) VALUES (?, 'q2', 'wrong', 'check the sign', ?, ?)").run(s.assignmentId, s.tutorId, now.toISOString());
  queueAgentEvent(s.db, 'booked', addBooking(s.db, { ...s, startMs: DAY }), now, ON);
  const [hw] = give(s).homework;
  assert.deepEqual(hw.marks, [{ question: s.homework.questions[1].prompt, mark: 'wrong', comment: 'check the sign' }]);
  // Homework from before copies were kept still gives its marks.
  s.db.exec("DELETE FROM game_copies; UPDATE agent_events SET state = 'waiting'");
  assert.equal(give(s).homework[0].marks[0].question, 'q2');
});

test('two runs at once, one per student; a place frees when one ends or after an hour', () => {
  const s = loopDb();
  const students = [s.studentId, addStudent(s.db, s.master, s), addStudent(s.db, s.master, s)];
  for (const studentId of [students[0], ...students]) queueAgentEvent(s.db, 'booked', addBooking(s.db, { ...s, studentId, startMs: DAY }), now, ON);
  const [a, b] = [give(s), give(s)];
  assert.deepEqual([a.student.id, b.student.id], [students[0], students[1]], 'the second lesson of the first student waits');
  assert.equal(give(s), null);
  assert.equal(endAgentEvent(s.db, a.eventId, 'done', null, now), true);
  assert.equal(endAgentEvent(s.db, a.eventId, 'done', null, now), false, 'once');
  assert.equal(give(s).student.id, students[0]);
  assert.equal(give(s, later(HOUR - 1000)), null);
  assert.equal(give(s, later(HOUR + 1000)).student.id, students[2]);
});

test('a cancelled or finished lesson is not prepared', () => {
  const s = loopDb();
  const id = addBooking(s.db, { ...s, startMs: DAY });
  queueAgentEvent(s.db, 'booked', id, now, ON);
  queueAgentEvent(s.db, 'booked', addBooking(s.db, { ...s, startMs: HOUR, minutes: 45 }), now, ON);
  s.db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(id);
  assert.equal(give(s, later(3 * HOUR)), null);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE state = 'dropped'").get().n, 2);
});

test('a filed report queues one event, which waits for its PDF up to an hour', () => {
  const s = loopDb();
  const id = addBooking(s.db, { ...s, startMs: -2 * HOUR });
  const reportId = report(s, id, 'signs slip');
  assert.equal(give(s), null);
  assert.equal(give(s, later(HOUR + 1)).eventId, `report:b${id}`);
  const t = loopDb();
  const id2 = addBooking(t.db, { ...t, startMs: -2 * HOUR });
  t.db.prepare('DELETE FROM report_uploads WHERE report_id = ?').run(report(t, id2, 'x'));
  assert.equal(give(t).eventId, `report:b${id2}`);
  assert.ok(reportId);
});

test('a broken queue never breaks a report', () => {
  const s = loopDb();
  s.db.exec('DROP TABLE agent_events');
  const err = console.error; console.error = () => {};
  try { assert.ok(report(s, addBooking(s.db, s), 'x')); } finally { console.error = err; }
});

test('a lesson that is late or failed shows on the dashboard until it is ready or starts', () => {
  const s = loopDb();
  const id = addBooking(s.db, { ...s, startMs: DAY });
  queueAgentEvent(s.db, 'booked', id, now, ON);
  const shown = (at, who = s.tutor) => reviewList(s.db, who, at).map(i => [i.kind, i.text]);
  assert.deepEqual(shown(later(HOUR - 1000)), []);
  const line = [['lesson-not-ready', 'השיעור של \u2068Test Student\u2069 עוד לא מוכן ב־T3 Code.']];
  assert.deepEqual(shown(later(HOUR + 1000)), line);
  assert.deepEqual(shown(later(HOUR + 1000), s.other), []);
  assert.deepEqual(shown(later(DAY + 1000)), []);
  const e = give(s);
  endAgentEvent(s.db, e.eventId, 'failed', 'x', now);
  assert.deepEqual(shown(now), line);
  s.db.prepare("UPDATE agent_events SET state = 'done'").run();
  assert.deepEqual(shown(later(HOUR + 1000)), []);
});

test('the card says how a lesson stands, and a failed one can be prepared again', () => {
  const s = loopDb();
  const id = addBooking(s.db, { ...s, startMs: DAY });
  const state = (at = now) => lessonState(s.db, id, at), again = (at = now, tutorId = s.tutorId) => prepareAgain(s.db, tutorId, id, at);
  assert.equal(state(), 'failed', 'a booking whose event was lost');
  queueAgentEvent(s.db, 'booked', id, now, ON);
  assert.equal(state(), 'preparing');
  assert.equal(again(), false, 'already on its way');
  const e = give(s);
  assert.equal(state(later(HOUR + 1000)), 'late');
  assert.equal(again(later(HOUR + 1000)), false, 'the run may still be going: two would write in one folder');
  assert.equal(state(later(7 * HOUR + 1000)), 'failed', 'no word from the worker');
  endAgentEvent(s.db, e.eventId, 'failed', 'x', now);
  assert.equal(state(), 'failed');
  assert.equal(again(now, s.otherId), false, 'another tutor');
  assert.equal(again(later(DAY + 1000)), false, 'the lesson started');
  assert.equal(again(later(2 * HOUR)), true);
  assert.equal(state(later(2 * HOUR + 1000)), 'preparing', 'the hour starts over');
  assert.equal(give(s, later(2 * HOUR)).eventId, e.eventId);
  endAgentEvent(s.db, e.eventId, 'done', null, later(2 * HOUR));
  assert.equal(state(), 'ready');
  assert.equal(again(), false);
});

async function web() {
  const s = loopDb(), d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { ...s, startMs: DAY });
  await ensureFolders(s.db, d.api, [...studentFolders({ id: s.studentId, firstName: 'A', lastName: 'B' }), ...lessonFolders(s.studentId, bookingId, '2026-12-20')], now);
  const add = (folderKey, kind, studentId) => storeFile(s.db, d.api, { folderKey, name: 'a.png', kind, mimeType: 'image/png', bytes: new Uint8Array([1, 2]), studentId }, now);
  const mine = await add(`students/s${s.studentId}/lessons/b${bookingId}/family-files`, 'family-file', s.studentId);
  const others = await add('backups', 'backup', null);
  queueAgentEvent(s.db, 'booked', bookingId, now, ON);
  let clock = now;
  const h = createAgentHandlers({ db: s.db, master: s.master, drive: () => d.api, key: ON.LESSON_AGENT_KEY, now: () => clock });
  const req = (path, init = {}, key = ON.LESSON_AGENT_KEY) => new Request(`https://x.test/agent/${path}`, { method: 'POST', ...init, headers: { 'x-agent-key': key } });
  return { ...s, d, h, req, mine, others, at: t => { clock = t; } };
}

test('only the key opens the routes, and an unset key opens nothing', async () => {
  const w = await web();
  assert.equal((await w.h.next(w.req('next', {}, 'wrong'))).status, 401);
  assert.equal((await w.h.backup(w.req('backup', {}, ''))).status, 401);
  const off = createAgentHandlers({ db: w.db, master: w.master, drive: () => null, key: undefined, now: () => now });
  assert.equal((await off.next(w.req('next', {}, ''))).status, 401);
});

test('an event opens its own files and nothing else', async () => {
  const w = await web();
  const url = `files/${w.mine.id}?event=booked:b1`;
  const get = u => w.h.file(w.req(u, { method: 'GET' }), u.split('/')[1].split('?')[0]);
  assert.equal((await get(url)).status, 404, 'not before the event is given out');
  const e = await (await w.h.next(w.req('next'))).json();
  assert.deepEqual(e.files, [{ id: w.mine.id, kind: 'family-file', name: 'a.png' }]);
  const r = await get(url);
  assert.deepEqual([r.status, new Uint8Array(await r.arrayBuffer())], [200, new Uint8Array([1, 2])]);
  assert.equal((await get(`files/${w.others.id}?event=booked:b1`)).status, 404);
  assert.equal((await get(`files/${w.mine.id}?event=booked:b2`)).status, 404);
  assert.equal((await w.h.ended(w.req('ended', { body: JSON.stringify({ eventId: 'booked:b1', status: 'done' }) }))).status, 204);
  assert.equal((await get(url)).status, 404, 'closed when the event ends');
  assert.equal((await w.h.next(w.req('next'))).status, 204);
  assert.equal((await w.h.ended(w.req('ended', { body: '{"eventId":"booked:b1","status":"x"}' }))).status, 400);
});

test('the nightly copy of the folders goes to Drive; 14 days are kept, apart from the database copies', async () => {
  const w = await web();
  for (let day = 0; day < 16; day++) {
    w.at(later(day * DAY));
    assert.equal((await w.h.backup(w.req('backup', { body: new Uint8Array([7]) }))).status, 204);
  }
  const names = w.db.prepare("SELECT name FROM drive_files WHERE kind = 'backup' AND trashed_at IS NULL AND name LIKE 'lessons-%' ORDER BY name").all().map(r => r.name);
  assert.equal(names.length, 14);
  assert.equal(names[0], 'lessons-2026-12-21-1200.tar');
  assert.equal((await w.h.backup(w.req('backup', { body: new Uint8Array() }))).status, 400);
});

test('the worker on the server and these routes understand each other', async t => {
  const w = await web();
  const http = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(`http://x.test${req.url}`, { method: req.method, headers: req.headers, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
    const route = req.url.split(/[/?]/)[2];
    const r = await (route === 'files' ? w.h.file(request, req.url.split(/[/?]/)[3]) : w.h[route](request));
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => http.listen(0, '127.0.0.1', r));
  t.after(() => http.close());
  const home = mkdtempSync(join(tmpdir(), 'agent-')), folder = join(home, `students/s${w.studentId}`), log = [];
  const worker = createWorker({
    home, key: ON.LESSON_AGENT_KEY, site: `http://127.0.0.1:${http.address().port}`, now: () => now, log: l => log.push(l),
    commands: {
      put: async (f, name, bytes) => { writeFileSync(join(f, 'files', name), bytes); return []; }, addProject: async () => {}, wallHolds: async () => true,
      threads: async () => [], startThread: async () => ({ threadId: 't', runId: 'r' }),
      commit: async () => {}, bundle: async () => Buffer.from('b'), tar: async () => Buffer.from('tar'),
    },
  });
  await worker.tick();
  assert.deepEqual(new Uint8Array(readFileSync(join(folder, `files/f${w.mine.id}-a.png`))), new Uint8Array([1, 2]));
  writeFileSync(join(folder, DONE_FILE), JSON.stringify({ eventId: 'booked:b1', status: 'done', summary: 'ok' }));
  await worker.tick();
  assert.equal(w.db.prepare('SELECT state FROM agent_events').get().state, 'done');
  assert.equal(await worker.backup(), true);
  assert.equal(count(w.db, "drive_files WHERE name LIKE 'lessons-%'"), 1);
  assert.deepEqual(log, ['booked:b1: started', 'booked:b1: done', 'backup: sent']);
});
