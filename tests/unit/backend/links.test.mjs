import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { addTutor, createStudent } from '../../../frontend/lib/server/accounts.ts';
import { TOKEN_PATTERN, hashToken } from '../../../frontend/lib/server/auth/tokens.ts';
import { issueEmailLink, issueSentLink, redeemLink } from '../../../frontend/lib/server/auth/links.ts';
import { allow } from '../../../frontend/lib/server/auth/rate-limit.ts';
import { fixture } from './tree-fixture.mjs';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const later = ms => new Date(now.getTime() + ms);
const MIN = 60_000, DAY = 24 * 60 * MIN;

function setup() {
  const db = openDatabase(':memory:');
  const tutorId = addTutor(db, { email: 'tutor@example.com', name: 'Test Tutor', role: 'tutor' }, NOW);
  const dana = createStudent(db, {
    firstName: 'Dana', lastName: 'Levi', grade: 8, levels: [], tutorId, payerEmail: 'parent@example.com', studentEmail: 'kid@example.com',
  }, fixture(), NOW);
  return { db, dana };
}

test('an emailed link is issued only for an email on an account', () => {
  const { db } = setup();
  assert.equal(issueEmailLink(db, 'nobody@example.com', now), null);
  const token = issueEmailLink(db, ' Parent@Example.com', now);
  assert.match(token, TOKEN_PATTERN);
  assert.deepEqual(db.prepare('SELECT token_hash, email, student_id FROM sign_in_links').all().map(r => ({ ...r })),
    [{ token_hash: hashToken(token), email: 'parent@example.com', student_id: null }]);
});

test('an emailed link works once and only for 20 minutes', () => {
  const { db } = setup();
  const token = issueEmailLink(db, 'parent@example.com', now);
  assert.deepEqual(redeemLink(db, token, now), { email: 'parent@example.com', studentId: null });
  assert.equal(redeemLink(db, token, now), null);
  const fresh = issueEmailLink(db, 'parent@example.com', now);
  assert.equal(redeemLink(db, fresh, later(20 * MIN + 1)), null);
});

test('a sent link works many times for 30 days and names its student', () => {
  const { db, dana } = setup();
  const token = issueSentLink(db, dana, 'kid@example.com', now);
  assert.deepEqual(redeemLink(db, token, now), { email: 'kid@example.com', studentId: dana });
  assert.deepEqual(redeemLink(db, token, later(DAY)), { email: 'kid@example.com', studentId: dana });
  assert.equal(redeemLink(db, token, later(30 * DAY + 1)), null);
});

test('a sent link is only for an email on its student', () => {
  const { db, dana } = setup();
  assert.throws(() => issueSentLink(db, dana, 'nobody@example.com', now));
});

test('a link stops working when its email leaves the account', () => {
  const { db, dana } = setup();
  const sent = issueSentLink(db, dana, 'kid@example.com', now);
  const emailed = issueEmailLink(db, 'kid@example.com', now);
  db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  assert.equal(redeemLink(db, sent, now), null);
  assert.equal(redeemLink(db, emailed, now), null);
});

test('a malformed token redeems nothing', () => {
  const { db } = setup();
  assert.equal(redeemLink(db, 'nope', now), null);
  assert.equal(redeemLink(db, 'A'.repeat(43), now), null);
});

test('the rate limit allows the limit and refuses the next', () => {
  const { db } = setup();
  assert.deepEqual([1, 2, 3, 4].map(() => allow(db, 'k', 3, 3_600_000, now)), [true, true, true, false]);
  assert.equal(allow(db, 'other', 3, 3_600_000, now), true);
  assert.equal(allow(db, 'k', 3, 3_600_000, later(3_600_001)), true);
});
