import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login } from './harness.mjs';

const now = new Date().toISOString();
const recent = new Date(Date.now() - 86400000).toISOString();
const sample = JSON.parse(readFileSync(new URL('../../src/lib/server/native-learning/review-sample.json', import.meta.url)));

function tutorCookie(id, prefix = 'assigned-tutor:') {
  const payload = `${id}.${Date.now() + 600_000}`;
  const signature = createHmac('sha256', 'test-secret-not-a-real-one').update(prefix + payload).digest('base64url');
  return `maab_session=${payload}.${signature}`;
}

async function fixture(t, options) {
  const server = await startServer(options);
  t.after(server.stop);
  const db = new DatabaseSync(server.dbPath, { timeout: 5000 });
  t.after(() => db.close());
  const owner = await login(server.baseUrl);
  const tutor = tutorCookie(2);
  const request = (cookie, method, path, body, options = {}) => fetch(server.baseUrl + path, {
    method, redirect: 'manual',
    headers: { Cookie: cookie, Origin: server.baseUrl,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...options.init,
  });
  db.prepare("INSERT INTO teachers (id, name) VALUES (3, 'Tutor B')").run();
  db.prepare(`UPDATE teachers SET calendar_id = 'scope-calendar@example.test',
    busy_ics = (SELECT busy_ics FROM teachers WHERE id=1) WHERE id IN (2, 3)`).run();

  const students = {};
  for (const [code, teacherId, email] of [
    ['scope-a', 2, 'shared@example.test'], ['scope-b', 3, 'shared@example.test'],
    ['scope-none', null, 'unassigned@example.test'], ['scope-delete', 3, 'deletable@example.test'],
  ]) {
    const response = await request(owner, 'POST', '/api/students',
      { name: code, code, subject: 'מתמטיקה', level: 'כיתה ח', email });
    assert.equal(response.status, 200);
    students[code] = (await response.json()).student;
    db.prepare('UPDATE enrollments SET teacher_id=? WHERE student_id=?').run(teacherId, students[code].id);
  }

  const a = students['scope-a'];
  const b = students['scope-b'];
  const homework = Number(db.prepare("INSERT INTO homework (student_id, task, assigned_at) VALUES (?, 'Scope homework', ?)").run(b.id, now).lastInsertRowid);
  const payment = async student => {
    const response = await request(owner, 'POST', '/api/payments',
      { studentCode: student.code, amountAgorot: 12000, date: recent.slice(0, 10) });
    assert.equal(response.status, 200);
    const { id } = await response.json();
    db.prepare('UPDATE payments SET claimed_at=? WHERE id=?').run(now, id);
    return id;
  };
  const aCharge = await payment(a);
  const bCharge = await payment(b);
  const booking = (student, teacherId, state, authored) => {
    const enrollment = db.prepare('SELECT id FROM enrollments WHERE student_id=?').get(student.id);
    const insert = db.prepare(`INSERT INTO bookings_v2 (student_id, enrollment_id, teacher_id, start, "end", duration, at, status)
      VALUES (?, ?, ?, ?, ?, 45, ?, 'confirmed')`);
    const id = Number(insert.run(student.id, enrollment.id, teacherId, recent, recent, now).lastInsertRowid);
    const snapshot = { bookingId: id, studentId: student.id, start: recent, brief: { missing: ['topic', 'readiness'] }, authored };
    db.prepare('INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, student.id, state, JSON.stringify(snapshot), now, now);
    return id;
  };
  const ownBooking = booking(a, 2, 'needs-preparation');
  const bBooking = booking(b, 3, 'needs-preparation');
  const bReview = booking(b, 3, 'review', sample);
  const result = Number(db.prepare(`INSERT INTO native_results (student_id, booking_id, game_id, round_id, outcome, at)
    VALUES (?, ?, 'scope-game', 'scope-round', 'awaiting-review', ?)`).run(b.id, bBooking, now).lastInsertRowid);
  return { dataDir: server.dataDir, db, owner, tutor, request, students, aCharge, bCharge, homework, ownBooking, bBooking, bReview, result, booking };
}

async function assertHidden(f, method, path, body, missingPath, missingBody = body) {
  const version = f.db.prepare('PRAGMA data_version');
  const before = version.get().data_version;
  const denied = await f.request(f.tutor, method, path, body);
  assert.equal(denied.status, 404, `${method} ${path}`);
  if (missingPath) {
    const missing = await f.request(f.tutor, method, missingPath, missingBody);
    assert.equal(missing.status, 404, `${method} ${missingPath}`);
    // Next includes request-specific hydration scripts even on a 404. Check
    // those scripts for fixture data, then compare the rendered documents.
    const stableBody = async (response, requestedPath) => {
      const html = (await response.text()).replaceAll(/nonce="[^"]+"/g, 'nonce=""');
      if (process.env.MEABECLICK_TEST_RUNTIME !== 'next' || !requestedPath.startsWith('/app/')) return html;
      assert.doesNotMatch(html, /(?:shared|unassigned|deletable)@example\.test|Scope homework/);
      return html.replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    };
    assert.equal(await stableBody(denied, path), await stableBody(missing, missingPath));
  }
  assert.equal(version.get().data_version, before, `${method} ${path} wrote to the database`);
}

export { fixture, assertHidden, now, sample, tutorCookie };
