import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { createStudentTree, recordTreeEvents, readStudentTree } from '../../../frontend/lib/server/tree-store.ts';
import { masterTree } from '../../../frontend/lib/server/master.ts';
import { fixture, unsigned } from './tree-fixture.mjs';
import { seedStudent, NOW } from './helpers.mjs';

const mark = (nodeKey, color, extra = {}) => ({ nodeKey, color, source: 'report', actorTutorId: null, ref: null, at: NOW, ...extra });
const count = db => db.prepare('SELECT COUNT(*) AS n FROM tree_events').get().n;

function withTree(grade = 8) {
  const db = openDatabase(':memory:');
  const id = seedStudent(db, { grade });
  createStudentTree(db, id, fixture(), NOW);
  return { db, id };
}

test('a student tree is created only from a signed-off master', () => {
  const db = openDatabase(':memory:');
  const id = seedStudent(db, { grade: 8 });
  assert.throws(() => createStudentTree(db, id, unsigned(), NOW), /signed off/);
  createStudentTree(db, id, fixture(), NOW);
  assert.equal(db.prepare('SELECT master_version FROM student_trees').get().master_version, 1);
});

test('tree events are append-only', () => {
  const { db, id } = withTree();
  recordTreeEvents(db, id, fixture(), [mark('alg.base.a', 'green')]);
  assert.throws(() => db.prepare("UPDATE tree_events SET color = 'red'").run(), /append-only/);
  assert.throws(() => db.prepare('DELETE FROM tree_events').run(), /append-only/);
});

test('recording events checks every key before writing any', () => {
  const { db, id } = withTree();
  assert.throws(() => recordTreeEvents(db, id, fixture(), [mark('alg.base.a', 'green'), mark('gone.key', 'green')]), /unknown node gone.key/);
  assert.equal(count(db), 0);
});

test('an override needs a tutor', () => {
  const { db, id } = withTree();
  assert.throws(() => recordTreeEvents(db, id, fixture(), [mark('alg.base.a', 'green', { source: 'override' })]), /override needs a tutor/);
});

test('an event needs an exact ISO time', () => {
  const { db, id } = withTree();
  assert.throws(() => recordTreeEvents(db, id, fixture(), [mark('alg.base.a', 'green', { at: '2026-12-19' })]), /bad time 2026-12-19/);
  assert.equal(count(db), 0);
});

test('reading a tree computes colors from its stored events', () => {
  const { db, id } = withTree(8);
  const ids = recordTreeEvents(db, id, fixture(), [mark('alg.base.a', 'red')]);
  assert.equal(ids.length, 1);
  const tree = readStudentTree(db, id, fixture());
  assert.equal(tree.computed.skills['alg.base.a'].color, 'red');
  assert.equal(tree.masterVersion, 1);
  assert.equal(tree.events[0].source, 'report');
  assert.equal(tree.events[0].id, ids[0]);
});

test('reading a student without a tree is refused', () => {
  const db = openDatabase(':memory:');
  const id = seedStudent(db, { grade: 8 });
  assert.throws(() => readStudentTree(db, id, fixture()), new RegExp(`no tree for student ${id}`));
});

test('the committed master tree loads', () => {
  assert.notEqual(masterTree().reviewed, null);
  assert.ok(masterTree().topics.length > 0);
});
