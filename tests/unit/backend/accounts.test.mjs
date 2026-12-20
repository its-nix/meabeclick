import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import {
  AccountError, normalizeEmail, addTutor, activeTutorByEmail, activeTutorById, createStudent,
  addStudentEmail, getStudent, studentsForEmail, isPayer, setStudentGrade,
} from '../../../frontend/lib/server/accounts.ts';
import { recordTreeEvents, readStudentTree } from '../../../frontend/lib/server/tree-store.ts';
import { fixture, unsigned } from './tree-fixture.mjs';
import { NOW } from './helpers.mjs';

function setup() {
  const db = openDatabase(':memory:');
  const tutorId = addTutor(db, { email: 'tutor@example.com', name: 'Test Tutor', role: 'tutor' }, NOW);
  const student = (over = {}) => createStudent(db, {
    firstName: 'Dana', lastName: 'Levi', grade: 8, levels: [], tutorId, payerEmail: 'parent@example.com', ...over,
  }, fixture(), NOW);
  return { db, tutorId, student };
}
const code = c => err => err instanceof AccountError && err.code === c;

test('a student gets a payer email, an optional student email and a tree', () => {
  const { db, student } = setup();
  const id = student({ payerEmail: 'Parent@Example.com ', studentEmail: 'kid@example.com' });
  assert.deepEqual(getStudent(db, id).emails, [
    { email: 'parent@example.com', isPayer: true },
    { email: 'kid@example.com', isPayer: false },
  ]);
  assert.ok(db.prepare('SELECT 1 FROM student_trees WHERE student_id = ?').get(id));
});

test('an invalid email is refused with its code', () => {
  const { student } = setup();
  assert.equal(normalizeEmail('no-at'), null);
  assert.throws(() => student({ payerEmail: 'no-at' }), code('invalid-email'));
});

test('a student has at most two emails', () => {
  const { db, student } = setup();
  const id = student({ studentEmail: 'kid@example.com' });
  assert.throws(() => addStudentEmail(db, id, 'third@example.com', NOW), code('too-many-emails'));
});

test('the same email twice on one student is refused', () => {
  const { db, student } = setup();
  assert.throws(() => student({ studentEmail: 'parent@example.com' }), code('duplicate-email'));
  const id = student();
  assert.throws(() => addStudentEmail(db, id, 'PARENT@example.com', NOW), code('duplicate-email'));
});

test('one email can belong to siblings', () => {
  const { db, student } = setup();
  const a = student({ firstName: 'Dana' });
  const b = student({ firstName: 'Noa' });
  assert.deepEqual(studentsForEmail(db, 'parent@example.com'), [
    { id: a, firstName: 'Dana', lastName: 'Levi' },
    { id: b, firstName: 'Noa', lastName: 'Levi' },
  ]);
});

test('grade and levels must agree', () => {
  const { student } = setup();
  for (const bad of [{ grade: 9, levels: [4] }, { grade: 11, levels: [] }, { grade: 13, levels: [] }]) {
    assert.throws(() => student(bad), code('invalid-grade'), JSON.stringify(bad));
  }
});

test('high-school levels are stored sorted and unique', () => {
  const { db, student } = setup();
  assert.deepEqual(getStudent(db, student({ grade: 11, levels: [5, 3, 5] })).levels, [3, 5]);
});

test('a name must be 1 to 60 characters', () => {
  const { student } = setup();
  assert.throws(() => student({ firstName: '  ' }), code('invalid-name'));
  assert.throws(() => student({ lastName: 'x'.repeat(61) }), code('invalid-name'));
});

test('nothing is written when the master is unsigned', () => {
  const { db, tutorId } = setup();
  assert.throws(() => createStudent(db, {
    firstName: 'Dana', lastName: 'Levi', grade: 8, levels: [], tutorId, payerEmail: 'parent@example.com',
  }, unsigned(), NOW));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM students').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM student_emails').get().n, 0);
});

test('a grade change keeps evidence and recomputes gray and white', () => {
  const { db, student } = setup();
  const id = student({ grade: 8 });
  recordTreeEvents(db, id, fixture(), [{ nodeKey: 'alg.base.a', color: 'red', source: 'report', actorTutorId: null, ref: null, at: NOW }]);
  setStudentGrade(db, id, 9, []);
  const tree = readStudentTree(db, id, fixture());
  assert.equal(tree.computed.skills['alg.top.a'].color, 'white');
  assert.equal(tree.computed.skills['alg.base.a'].color, 'red');
});

test('a grade change does not stretch an old topic mark', () => {
  const { db, student } = setup();
  const id = student({ grade: 10, levels: [5] });
  recordTreeEvents(db, id, fixture(), [{ nodeKey: 'hs.four', color: 'red', source: 'report', actorTutorId: null, ref: null, at: NOW }]);
  setStudentGrade(db, id, 11, [5]);
  const tree = readStudentTree(db, id, fixture());
  assert.equal(tree.computed.skills['hs.four.a'].color, 'red');
  assert.equal(tree.computed.skills['hs.four.b'].color, 'white');
  assert.deepEqual(tree.events[0].scope, { grade: 10, levels: [5] });
});

test('only active tutors are found', () => {
  const { db, tutorId, student } = setup();
  assert.equal(activeTutorByEmail(db, 'TUTOR@example.com').id, tutorId);
  db.prepare('UPDATE tutors SET active = 0').run();
  assert.equal(activeTutorByEmail(db, 'tutor@example.com'), null);
  assert.equal(activeTutorById(db, tutorId), null);
  assert.throws(() => student(), code('unknown-tutor'));
});

test('isPayer is true only for the payer email', () => {
  const { db, student } = setup();
  const id = student({ studentEmail: 'kid@example.com' });
  assert.equal(isPayer(db, id, 'parent@example.com'), true);
  assert.equal(isPayer(db, id, 'kid@example.com'), false);
  assert.equal(isPayer(db, id, 'nobody@example.com'), false);
});

test('the add-tutor script adds a tutor', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-add-tutor-'));
  try {
    const path = join(dir, 'nested', 'test.db');
    const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/add-tutor.mjs', 'nikol@example.com', 'Nikol', 'tutor'], {
      env: { ...process.env, MEABECLICK_DB_PATH: path }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^tutor \d+ nikol@example.com/);
    const db = openDatabase(path);
    assert.equal(db.prepare("SELECT role FROM tutors WHERE email = 'nikol@example.com'").get().role, 'tutor');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
