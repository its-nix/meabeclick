import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, migrate, inTransaction } from '../../../frontend/lib/server/db.ts';
import { MIGRATIONS } from '../../../frontend/lib/server/migrations.ts';

const NOW = '2026-12-19T10:00:00.000Z';
const versions = db => db.prepare('SELECT version FROM schema_version ORDER BY version').all().map(r => r.version);

test('migrations apply once and record their version', () => {
  const db = openDatabase(':memory:');
  migrate(db, MIGRATIONS);
  assert.deepEqual(versions(db), MIGRATIONS.map(m => m.version));
  assert.equal(versions(db)[0], 1);
});

test('a registry with a repeated version is refused', () => {
  const db = openDatabase(':memory:');
  assert.throws(() => migrate(db, [{ version: 9, name: 'a', sql: '' }, { version: 9, name: 'b', sql: '' }]), /version 9 .*twice/);
});

test('a failing migration leaves nothing behind', () => {
  const db = openDatabase(':memory:', []);
  assert.throws(() => migrate(db, [{ version: 2, name: 'bad', sql: 'CREATE TABLE t (x); SELECT nope();' }]));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 't'").get().n, 0);
  assert.deepEqual(versions(db), []);
});

test('foreign keys are enforced', () => {
  const db = openDatabase(':memory:');
  assert.throws(() => db.prepare("INSERT INTO students (first_name, last_name, grade, tutor_id, created_at) VALUES ('A','B',8,99,?)").run(NOW), /FOREIGN KEY/);
});

test('a student has at most two emails, one of them the payer', () => {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (id, email, name, role, created_at) VALUES (1, 'tutor@example.com', 'Tutor', 'tutor', ?)").run(NOW);
  db.prepare("INSERT INTO students (id, first_name, last_name, grade, tutor_id, created_at) VALUES (1, 'A', 'B', 8, 1, ?)").run(NOW);
  const add = db.prepare('INSERT INTO student_emails (student_id, email, is_payer, added_at) VALUES (1, ?, ?, ?)');
  add.run('parent@example.com', 1, NOW);
  add.run('kid@example.com', 0, NOW);
  assert.throws(() => add.run('third@example.com', 0, NOW), /at most two emails/);
  db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  assert.throws(() => add.run('other@example.com', 1, NOW), /UNIQUE/);
});

test('a transaction rolls back on error and nests inside another', () => {
  const db = openDatabase(':memory:');
  const insert = () => db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('t@example.com', 'T', 'tutor', ?)").run(NOW);
  assert.throws(() => inTransaction(db, () => { insert(); throw new Error('boom'); }), /boom/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tutors').get().n, 0);
  assert.throws(() => inTransaction(db, () => { inTransaction(db, insert); throw new Error('outer'); }), /outer/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tutors').get().n, 0);
  assert.equal(inTransaction(db, () => { insert(); return 'ok'; }), 'ok');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tutors').get().n, 1);
});
