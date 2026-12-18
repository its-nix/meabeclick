import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAdminPasswordStrength, MIN_ADMIN_PASSWORD_LENGTH } from '../../src/lib/server/boot-checks.ts';

function warnings(password) {
  const saved = process.env.ADMIN_PASSWORD;
  const original = console.warn;
  const lines = [];
  console.warn = (...parts) => lines.push(parts.join(' '));
  if (password === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = password;
  try {
    checkAdminPasswordStrength();
  } finally {
    console.warn = original;
    if (saved === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = saved;
  }
  return lines;
}

test('a short ADMIN_PASSWORD warns at boot, without printing it and without throwing', () => {
  const lines = warnings('short-pass');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /ADMIN_PASSWORD/);
  assert.doesNotMatch(lines[0], /short-pass/);
});

test('a password of the minimum length, or one that is not set, does not warn here', () => {
  assert.deepEqual(warnings('x'.repeat(MIN_ADMIN_PASSWORD_LENGTH)), []);
  // An unset password is already a boot failure in checkEnv; this check adds nothing to it.
  assert.deepEqual(warnings(undefined), []);
});
