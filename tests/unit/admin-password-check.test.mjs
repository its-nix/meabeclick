// The owner's password is compared whole, whatever its length.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const LONG = 'correct horse battery staple '.repeat(5);      // 145 bytes
process.env.ADMIN_PASSWORD = LONG;
process.env.SESSION_SECRET = 'admin-password-test-secret';
const { checkPassword } = await import('../../src/lib/server/auth.ts');

test('a password longer than 64 bytes is accepted as typed', () => {
  assert.equal(checkPassword(LONG), true);
});

test('no part of a long password is ignored', () => {
  assert.equal(checkPassword(LONG.slice(0, 64)), false, 'the first 64 bytes alone');
  assert.equal(checkPassword(LONG.slice(0, -1) + 'X'), false, 'only the last character differs');
  assert.equal(checkPassword(LONG + 'x'), false, 'one character more');
  assert.equal(checkPassword(''), false);
});
