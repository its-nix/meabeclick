import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { addTutor, createStudent } from '../../../frontend/lib/server/accounts.ts';
import { hashToken, TOKEN_PATTERN } from '../../../frontend/lib/server/auth/tokens.ts';
import { createSession, readSession, selectStudent, endSession } from '../../../frontend/lib/server/auth/sessions.ts';
import { fixture } from './tree-fixture.mjs';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const later = ms => new Date(now.getTime() + ms);
const HOUR = 3_600_000, DAY = 24 * HOUR;

function setup() {
  const db = openDatabase(':memory:');
  const tutorId = addTutor(db, { email: 'tutor@example.com', name: 'Test Tutor', role: 'tutor' }, NOW);
  const student = (first, payerEmail, studentEmail = null) =>
    createStudent(db, { firstName: first, lastName: 'Levi', grade: 8, levels: [], tutorId, payerEmail, studentEmail }, fixture(), NOW);
  const dana = student('Dana', 'parent@example.com', 'kid@example.com');
  const noa = student('Noa', 'parent@example.com');
  const other = student('Omer', 'other@example.com');
  return { db, tutorId, dana, noa, other };
}

test('Google sessions last 180 days for families and 7 for tutors, link sessions 12 hours', () => {
  const { db, tutorId, dana } = setup();
  const family = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, true, now);
  const tutor = createSession(db, { kind: 'tutor', tutorId }, true, now);
  const link = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, false, now);
  assert.equal(family.expiresAt.getTime() - now.getTime(), 180 * DAY);
  assert.equal(tutor.expiresAt.getTime() - now.getTime(), 7 * DAY);
  assert.equal(link.expiresAt.getTime() - now.getTime(), 12 * HOUR);
  assert.equal(link.persistent, false);
  assert.throws(() => createSession(db, { kind: 'tutor', tutorId }, false, now));
});

test('a session token is stored only as its hash', () => {
  const { db, dana } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, true, now);
  assert.match(token, TOKEN_PATTERN);
  assert.deepEqual(db.prepare('SELECT token_hash FROM sessions').all().map(r => r.token_hash), [hashToken(token)]);
  assert.notEqual(hashToken(token), token);
});

test('an expired session does not read', () => {
  const { db, dana } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, false, now);
  assert.notEqual(readSession(db, token, later(12 * HOUR - 1)), null);
  assert.equal(readSession(db, token, later(12 * HOUR + 1)), null);
});

test('a malformed or unknown token does not read', () => {
  const { db } = setup();
  assert.equal(readSession(db, undefined, now), null);
  assert.equal(readSession(db, 'short', now), null);
  assert.equal(readSession(db, 'A'.repeat(43), now), null);
});

test('a session knows whether its email pays for the selected student', () => {
  const { db, dana } = setup();
  const parent = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, true, now);
  const kid = createSession(db, { kind: 'family', email: 'kid@example.com', studentId: dana }, true, now);
  assert.deepEqual(readSession(db, parent.token, now), { kind: 'family', email: 'parent@example.com', studentId: dana, isPayer: true });
  assert.deepEqual(readSession(db, kid.token, now), { kind: 'family', email: 'kid@example.com', studentId: dana, isPayer: false });
});

test('a session ends when its email leaves the student', () => {
  const { db, dana } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'kid@example.com', studentId: dana }, true, now);
  db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  assert.equal(readSession(db, token, now), null);
});

test('a session without a student ends when its email is on no student', () => {
  const { db } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'kid@example.com', studentId: null }, true, now);
  assert.equal(readSession(db, token, now).studentId, null);
  db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  assert.equal(readSession(db, token, now), null);
});

test('a deactivated tutor\'s session does not read', () => {
  const { db, tutorId } = setup();
  const { token } = createSession(db, { kind: 'tutor', tutorId }, true, now);
  assert.equal(readSession(db, token, now).tutor.email, 'tutor@example.com');
  db.prepare('UPDATE tutors SET active = 0').run();
  assert.equal(readSession(db, token, now), null);
});

test('a family session can select only a student its email is on', () => {
  const { db, noa, other } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: null }, false, now);
  assert.equal(selectStudent(db, token, other, now), false);
  assert.equal(readSession(db, token, now).studentId, null);
  assert.equal(selectStudent(db, token, noa, now), true);
  assert.equal(readSession(db, token, now).studentId, noa);
});

test('ending a session removes it', () => {
  const { db, dana } = setup();
  const { token } = createSession(db, { kind: 'family', email: 'parent@example.com', studentId: dana }, true, now);
  endSession(db, token);
  assert.equal(readSession(db, token, now), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});
