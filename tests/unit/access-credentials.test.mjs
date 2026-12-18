import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

let access;
let db;
let accountId;
let firstStudentId;
let siblingId;

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'access-credentials-'));
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.SITE_URL = 'https://example.test';
  access = await import(`../../src/lib/server/access-credentials.ts?test=${Date.now()}`);
  ({ handle: db } = await import(`../../src/lib/server/db.ts?test=${Date.now()}`));

  db().prepare(`INSERT INTO accounts (name, credential, is_self, created_at, email) VALUES (?, ?, 0, ?, ?)`)
    .run('משפחה', 'legacy-unused', new Date().toISOString(), 'family@example.test');
  accountId = Number(db().prepare(`SELECT id FROM accounts`).get().id);
  const addStudent = db().prepare(`
    INSERT INTO students_v2 (code, name, emoji, account_id, progress, credential, created_at)
    VALUES (?, ?, '🎓', ?, 0, 'legacy-unused', ?)
  `);
  firstStudentId = Number(addStudent.run('first', 'ראשון', accountId, new Date().toISOString()).lastInsertRowid);
  siblingId = Number(addStudent.run('sibling', 'אחות', accountId, new Date().toISOString()).lastInsertRowid);
});

test('account credentials are 15-minute, hashed at rest, and one-time', () => {
  const issued = access.issueAccountCredential(accountId, { type: 'self_service', id: accountId }, { provesInbox: true });
  assert.match(issued.link, /^https:\/\/example\.test\/enter#[A-Za-z0-9_-]{40,}$/);
  assert.equal(issued.expiresAt - issued.createdAt, 15 * 60 * 1000);

  const token = issued.link.split('#')[1];
  const stored = db().prepare(`SELECT * FROM access_credentials WHERE id = ?`).get(issued.id);
  assert.ok(stored.secret_hash);
  assert.equal(stored.secret_hash.includes(token), false);
  assert.equal(JSON.stringify(stored).includes(token), false);

  assert.deepEqual(access.consumeLinkCredential(token), { kind: 'account', id: accountId });
  assert.equal(access.consumeLinkCredential(token), null, 'replay must fail');
  assert.deepEqual(
    db().prepare(`SELECT outcome FROM access_credential_audit WHERE credential_id = ? ORDER BY id`).all(issued.id).map(row => row.outcome),
    ['consumed', 'replayed'],
  );
});

test('expired links fail with the same null result without logging their secret', () => {
  const issued = access.issueAccountCredential(accountId, { type: 'self_service', id: accountId }, { provesInbox: true });
  const token = issued.link.split('#')[1];
  db().prepare(`UPDATE access_credentials SET expires_at = ? WHERE id = ?`)
    .run(new Date(Date.now() - 1).toISOString(), issued.id);

  const messages = [];
  const original = console.error;
  console.error = (...parts) => messages.push(parts.join(' '));
  try {
    assert.equal(access.consumeLinkCredential(token), null);
  } finally {
    console.error = original;
  }
  assert.equal(messages.join('\n').includes(token), false);
  assert.equal(db().prepare(`SELECT outcome FROM access_credential_audit WHERE credential_id = ?`).get(issued.id).outcome, 'expired');
});

test('student issuance atomically replaces its unused link but not a sibling', () => {
  const first = access.issueStudentCredentials(firstStudentId, { type: 'parent', id: accountId });
  const sibling = access.issueStudentCredentials(siblingId, { type: 'parent', id: accountId });
  const replacement = access.issueStudentCredentials(firstStudentId, { type: 'parent', id: accountId });

  assert.equal(access.consumeLinkCredential(first.link.split('#')[1]), null, 'old link is revoked');
  assert.deepEqual(access.consumeLinkCredential(replacement.link.split('#')[1]), { kind: 'student', id: firstStudentId });
  assert.deepEqual(access.consumeLinkCredential(sibling.link.split('#')[1]), { kind: 'student', id: siblingId });
});

test('simultaneous redemption has exactly one winner', async () => {
  const issued = access.issueAccountCredential(accountId, { type: 'self_service', id: accountId }, { provesInbox: true });
  const token = issued.link.split('#')[1];

  const results = await Promise.all([
    Promise.resolve().then(() => access.consumeLinkCredential(token)),
    Promise.resolve().then(() => access.consumeLinkCredential(token)),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(results.find(Boolean), { kind: 'account', id: accountId });
});

test('malformed and unknown credentials are rejected and counted, never written to the audit table', () => {
  const before = access.rejectedCredentialCounts();
  const rowsBefore = Number(db().prepare(`SELECT COUNT(*) AS count FROM access_credential_audit`).get().count);
  assert.equal(access.consumeLinkCredential('short-secret'), null);
  assert.equal(access.consumeLinkCredential('A'.repeat(43)), null);
  const after = access.rejectedCredentialCounts();
  assert.equal(after.malformed, before.malformed + 1);
  assert.equal(after.unknown, before.unknown + 1);
  assert.equal(Number(db().prepare(`SELECT COUNT(*) AS count FROM access_credential_audit`).get().count), rowsBefore);
});

test('sustained junk traffic cannot flush the audit evidence of real credentials', () => {
  const issued = access.issueAccountCredential(accountId, { type: 'self_service', id: accountId }, { provesInbox: true });
  assert.ok(access.consumeLinkCredential(issued.link.split('#')[1]));
  for (let attempt = 0; attempt < 10_050; attempt++) {
    assert.equal(access.consumeLinkCredential(attempt % 2 ? 'short-secret' : 'B'.repeat(43)), null);
  }
  assert.deepEqual(
    db().prepare(`SELECT outcome FROM access_credential_audit WHERE credential_id = ?`).all(issued.id).map(row => row.outcome),
    ['consumed'],
  );
});

test('secrets are stored under a keyed hash, and a link stored under the old plain hash still redeems once', () => {
  const issued = access.issueAccountCredential(accountId, { type: 'self_service', id: accountId }, { provesInbox: true });
  const token = issued.link.split('#')[1];
  const plain = createHash('sha256').update(`link:${token}`).digest('hex');
  const stored = db().prepare(`SELECT secret_hash FROM access_credentials WHERE id = ?`).get(issued.id).secret_hash;
  assert.notEqual(stored, plain, 'a database reader cannot recompute the stored value from the secret alone');

  db().prepare(`UPDATE access_credentials SET secret_hash = ? WHERE id = ?`).run(plain, issued.id);
  assert.ok(access.peekLinkCredential(token), 'issued before the keyed hash: still previewable');
  assert.deepEqual(access.consumeLinkCredential(token), { kind: 'account', id: accountId });
  assert.equal(access.consumeLinkCredential(token), null);
});

test('the first redemption for an account ends its earlier sessions; later ones leave them alone', () => {
  const email = 'fresh@example.test';
  const fresh = Number(db().prepare(`INSERT INTO accounts (name, credential, is_self, created_at, email) VALUES ('חדשה', 'x', 0, ?, ?)`)
    .run(new Date().toISOString(), email).lastInsertRowid);
  const version = () => db().prepare(`SELECT session_version AS v FROM accounts WHERE id = ?`).get(fresh).v;
  assert.equal(version(), 0);
  access.consumeLinkCredential(access.issueAccountCredential(fresh, { type: 'system' }, { provesInbox: true }).link.split('#')[1]);
  assert.equal(version(), 1, 'a session made when the account was created by an unverified booking is now dead');
  access.consumeLinkCredential(access.issueAccountCredential(fresh, { type: 'system' }, { provesInbox: true }).link.split('#')[1]);
  assert.equal(version(), 1, 'a second device signing in does not sign out the first');
});

test('issuing a student a new link ends that student\'s sessions and nobody else\'s', () => {
  const version = id => db().prepare(`SELECT session_version AS v FROM students_v2 WHERE id = ?`).get(id).v;
  const [first, sibling] = [version(firstStudentId), version(siblingId)];
  access.issueStudentCredentials(firstStudentId, { type: 'parent', id: accountId });
  assert.equal(version(firstStudentId), first + 1);
  assert.equal(version(siblingId), sibling);
});

test('WhatsApp invitations last 48 hours and a preview does not consume them', () => {
  const issued = access.issueStudentCredentials(firstStudentId, { type: 'parent', id: accountId });
  const token = issued.link.split('#')[1];
  assert.equal(issued.expiresAt - issued.createdAt, 48 * 60 * 60 * 1000);
  assert.ok(access.peekLinkCredential(token));
  assert.ok(access.peekLinkCredential(token), 'preview does not consume');
  assert.deepEqual(access.consumeLinkCredential(token), { kind: 'student', id: firstStudentId });
  assert.equal(access.consumeLinkCredential(token), null, 'a consumed invitation cannot be reused');
});
