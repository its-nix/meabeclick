import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const script = resolve('server/save-keys.sh');

/** A stand-in ssh that runs the remote command here, against a fake checkout. */
function fakeServer(files) {
  const box = mkdtempSync(join(tmpdir(), 'keys-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(box, name), body);
  writeFileSync(join(box, 'ssh'), '#!/bin/sh\nshift\nexec sh -c "$*"\n');
  chmodSync(join(box, 'ssh'), 0o755);
  return box;
}

const run = (box, dest) => spawnSync('bash', [script, 'box', dest], {
  env: { ...process.env, PATH: `${box}:${process.env.PATH}`, REMOTE_DIR: box }, encoding: 'utf8',
});

test('copies both key files, readable by the owner only', () => {
  const box = fakeServer({ '.env': 'SECRET=one\n', 'service-account.json': '{"k":1}\n' });
  const dest = join(box, 'out');
  const r = run(box, dest);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(dest, '.env'), 'utf8'), 'SECRET=one\n');
  assert.equal(readFileSync(join(dest, 'service-account.json'), 'utf8'), '{"k":1}\n');
  assert.equal(statSync(dest).mode & 0o777, 0o700);
  assert.equal(statSync(join(dest, '.env')).mode & 0o777, 0o600);
  assert.ok(!(r.stdout + r.stderr).includes('SECRET=one'));
});

test('a failed read keeps the copy already saved', () => {
  const box = fakeServer({ '.env': 'SECRET=one\n', 'service-account.json': '{}\n' });
  const dest = join(box, 'out');
  assert.equal(run(box, dest).status, 0);
  writeFileSync(join(box, '.env'), '');
  assert.notEqual(run(box, dest).status, 0);
  assert.equal(readFileSync(join(dest, '.env'), 'utf8'), 'SECRET=one\n');
});

test('refuses to write the keys inside a git checkout', () => {
  const box = fakeServer({ '.env': 'SECRET=one\n', 'service-account.json': '{}\n' });
  const r = run(box, resolve('keys-should-not-land-here'));
  assert.notEqual(r.status, 0);
  assert.ok(!existsSync('keys-should-not-land-here'));
});
