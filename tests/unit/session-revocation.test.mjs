import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import '../route-aliases.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'session-revocation-')), 'test.sqlite');
process.env.SESSION_SECRET = 'session-revocation-test-secret';
process.env.ADMIN_PASSWORD = 'correct horse battery staple';

const { handle } = await import('../../src/lib/server/db.ts');
const entities = await import('../../src/lib/server/entities.ts');
const auth = await import('../../src/lib/server/auth.ts');
const family = await import('../../src/lib/server/family-auth.ts');
const versions = await import('../../src/lib/server/session-version.ts');
const logout = await import('../../src/routes/api/logout/+server.ts');
const credentials = await import('../../src/lib/server/access-credentials.ts');
const familyRoute = await import('../../src/routes/api/family/+server.ts');

const hmac = payload => createHmac('sha256', process.env.SESSION_SECRET).update(payload).digest('base64url');
const owner = () => entities.ownerTeacher();
let accountId;
let studentId;

before(() => {
  accountId = entities.createAccount({ name: 'משפחה', credential: 'x', email: 'sessions@example.test' }).id;
  studentId = entities.createStudent({ code: 'sess', name: 'ילד', accountId, credential: 'y' }).id;
});

const jar = () => { const deleted = []; return { deleted, set() {}, get() {}, delete: name => deleted.push(name) }; };

/* ── tutor sessions ── */

test('a tutor token minted before versions existed (no version field) keeps working', () => {
  const payload = `${owner().id}.${Date.now() + 60_000}`;
  const legacy = `${payload}.${hmac('tutor:' + payload)}`;
  assert.deepEqual(auth.validToken(legacy), { teacherId: owner().id, role: 'owner' });
});

test('a tutor token carries the version, and raising it ends the session', () => {
  const token = auth.makeToken(owner().id);
  assert.equal(token.split('.').length, 4, 'id.expiry.version.signature');
  assert.ok(auth.validToken(token));
  versions.revokeSessions('teacher', owner().id);
  assert.equal(auth.validToken(token), null);
  assert.ok(auth.validToken(auth.makeToken(owner().id)), 'a session minted afterwards is fine');
});

test('a version cannot be edited into a signed token', () => {
  const token = auth.makeToken(owner().id);
  const [id, exp, , signature] = token.split('.');
  assert.equal(auth.validToken(`${id}.${exp}.9.${signature}`), null);
});

test('admin sessions last 7 days', () => {
  const expiry = Number(auth.makeToken(owner().id).split('.')[1]);
  const week = 7 * 24 * 3600 * 1000;
  assert.ok(Math.abs(expiry - (Date.now() + week)) < 5000);
  assert.equal(auth.COOKIE_MAX_AGE_SEC, week / 1000);
});

test('logging out ends the tutor\'s sessions on every device', async () => {
  const token = auth.makeToken(owner().id);
  const tutor = auth.validToken(token);
  const cookies = jar();
  await logout.POST({ cookies, locals: { tutor } });
  assert.deepEqual(cookies.deleted, [auth.COOKIE_NAME]);
  assert.equal(auth.validToken(token), null);
});

test('the password is compared whole: a long password is not cut off at 64 bytes', () => {
  assert.equal(auth.checkPassword('correct horse battery staple'), true);
  assert.equal(auth.checkPassword('correct horse battery stapl'), false);
  assert.equal(auth.checkPassword(''), false);
  // Same first 64 bytes as a (hypothetical) longer password would have matched before.
  assert.equal(auth.checkPassword('correct horse battery staple' + 'x'.repeat(100)), false);
});

/* ── family sessions ── */

test('a family token minted before versions existed (four fields) keeps working', () => {
  const payload = `u.a.${accountId}.${Date.now() + 60_000}`;
  assert.deepEqual(family.verifyFamilyToken(`${payload}.${hmac(payload)}`), { kind: 'account', id: accountId });
  const student = `u.s.${studentId}.${Date.now() + 60_000}`;
  assert.deepEqual(family.verifyFamilyToken(`${student}.${hmac(student)}`), { kind: 'student', id: studentId });
});

test('a family token carries the version and stops working when it moves on', () => {
  const cookies = { sent: [], set(name, value) { this.sent.push(value); }, get() { return this.sent[0]; }, delete() {} };
  family.setFamilySession(cookies, { kind: 'account', id: accountId }, { persistent: true });
  assert.equal(cookies.sent[0].split('.').length, 6, 'u.kind.id.expiry.version.signature');
  assert.deepEqual(family.readFamilySession(cookies), { kind: 'account', id: accountId });
  versions.revokeSessions('account', accountId);
  assert.equal(family.readFamilySession(cookies), null);
});

test('a token for a row that no longer exists is refused', () => {
  const payload = `u.a.987654.${Date.now() + 60_000}`;
  assert.equal(family.verifyFamilyToken(`${payload}.${hmac(payload)}`), null);
});

test('signing out of the family page ends that subject\'s sessions everywhere, and only theirs', async () => {
  const mint = identity => {
    const cookies = { sent: [], set(name, value) { this.sent.push(value); }, get() { return this.sent[0]; }, delete() {} };
    family.setFamilySession(cookies, identity, { persistent: true });
    return cookies;
  };
  const parent = mint({ kind: 'account', id: accountId });
  const child = mint({ kind: 'student', id: studentId });
  await familyRoute.DELETE({ cookies: jar(), locals: { family: { kind: 'student', id: studentId } } });
  assert.equal(family.readFamilySession(child), null, 'the child is signed out on every device');
  assert.deepEqual(family.readFamilySession(parent), { kind: 'account', id: accountId }, 'the parent is not');
  await familyRoute.DELETE({ cookies: jar(), locals: { family: { kind: 'account', id: accountId } } });
  assert.equal(family.readFamilySession(parent), null);
});

test('a booking-made session dies when the real owner first proves the inbox, and only then', () => {
  const booked = entities.createAccount({ name: 'מוזמן', credential: 'z', email: 'victim@example.test' }).id;
  const cookies = { sent: [], set(name, value) { this.sent.push(value); }, get() { return this.sent[0]; }, delete() {} };
  family.setFamilySession(cookies, { kind: 'account', id: booked }, { persistent: false });
  assert.ok(family.readFamilySession(cookies), 'the booker is signed in');

  versions.proveAccountInbox(booked);
  assert.equal(family.readFamilySession(cookies), null, 'proof of the inbox ends the booker\'s session');

  const owners = { sent: [], set(name, value) { this.sent.push(value); }, get() { return this.sent[0]; }, delete() {} };
  family.setFamilySession(owners, { kind: 'account', id: booked }, { persistent: true });
  versions.proveAccountInbox(booked);
  assert.ok(family.readFamilySession(owners), 'a later proof does not sign out the owner\'s other devices');
  assert.ok(handle().prepare('SELECT email_verified_at FROM accounts WHERE id = ?').get(booked).email_verified_at);
});

/* ── the link a booking hands back is not proof of the inbox ── */

const sessionCookie = (identity, persistent = false) => {
  const jarOf = { sent: [], set(name, value) { this.sent.push(value); }, get() { return this.sent[0]; }, delete() {} };
  family.setFamilySession(jarOf, identity, { persistent });
  return jarOf;
};
const secretOf = link => link.slice(link.indexOf('#') + 1);

test('redeeming the link a booking handed to its booker does not count as the owner proving the inbox', () => {
  const victim = entities.createAccount({ name: 'קורבן', credential: 'v', email: 'victim2@example.test' }).id;
  const bookerSession = sessionCookie({ kind: 'account', id: victim });

  const emailed = credentials.issueAccountCredential(victim, { type: 'system' });
  const handoff = credentials.issueAccountCredential(victim, { type: 'system' }, { provesInbox: false, keepOthers: true });

  assert.deepEqual(credentials.consumeLinkCredential(secretOf(handoff.link)), { kind: 'account', id: victim });
  assert.ok(family.readFamilySession(bookerSession), 'redeeming the handed-over link leaves the booker in');
  assert.equal(handle().prepare('SELECT email_verified_at FROM accounts WHERE id = ?').get(victim).email_verified_at, null);

  assert.deepEqual(credentials.consumeLinkCredential(secretOf(emailed.link)), { kind: 'account', id: victim },
    'the emailed link is still valid beside the handed-over one');
  assert.equal(family.readFamilySession(bookerSession), null, 'the owner opening the emailed link ends the booker\'s session');
  assert.ok(handle().prepare('SELECT email_verified_at FROM accounts WHERE id = ?').get(victim).email_verified_at);
});

test('a plain emailed link is proof, and issuing another normal link still replaces the unused one', () => {
  const account = entities.createAccount({ name: 'רגיל', credential: 'r', email: 'plain@example.test' }).id;
  const first = credentials.issueAccountCredential(account, { type: 'system' });
  const second = credentials.issueAccountCredential(account, { type: 'system' });
  assert.equal(credentials.consumeLinkCredential(secretOf(first.link)), null, 'superseded');
  assert.deepEqual(credentials.consumeLinkCredential(secretOf(second.link)), { kind: 'account', id: account });
  assert.ok(handle().prepare('SELECT email_verified_at FROM accounts WHERE id = ?').get(account).email_verified_at);
});
