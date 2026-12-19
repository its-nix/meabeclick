// A student's strands: topics outside their exam level dropped, then each strand unfolded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STRANDS } from '../../../frontend/lib/tree/master.ts';
import { unfoldStrand } from '../../../frontend/lib/tree/unfold.ts';
import { gradesText, levelTree, placesCount, skillInLevel, studentStrands, topicGrades } from '../../../frontend/lib/tree/student-view.ts';
import { fixture } from '../backend/tree-fixture.mjs';

const S = (grade, levels = []) => ({ grade, levels });
const committed = () => JSON.parse(readFileSync(join(import.meta.dirname, '../../../templates/tree/master-tree.json'), 'utf8'));
const topicOf = (tree, key) => tree.topics.find(t => t.key === key);

test('a student below grade 10 keeps every topic', () => {
  assert.equal(levelTree(fixture(), S(8)).topics.length, fixture().topics.length);
  assert.ok(skillInLevel(topicOf(fixture(), 'hs.five').skills[0], S(8)));
});

test('a high-school student keeps only their level', () => {
  const t = levelTree(fixture(), S(11, [4]));
  assert.equal(topicOf(t, 'hs.five'), undefined);
  assert.deepEqual(topicOf(t, 'hs.four').skills.map(s => s.key), ['hs.four.a']);
  assert.deepEqual(topicOf(t, 'hs.four').needs, ['alg.top']);
  assert.ok(topicOf(t, 'alg.top'), 'grade 9 topics stay');
  const three = levelTree(fixture(), S(11, [3]));
  assert.equal(topicOf(three, 'hs.four'), undefined);
  assert.equal(topicOf(three, 'hs.five'), undefined);
  assert.ok(!studentStrands(fixture(), S(11, [3])).some(s => s.key === 'functions'));
});

test('no main copy sits under a topic outside the level', () => {
  const sk = (key, placements) => ({ key, title: key, basic: true, placements });
  const m = {
    ...fixture(),
    topics: [
      { key: 'f.base', title: 'f.base', strand: 'functions', emoji: '🧱', needs: [], skills: [sk('f.base.a', [{ grade: 9 }])] },
      { key: 'f.five', title: 'f.five', strand: 'functions', emoji: '🚀', needs: ['f.base'], skills: [sk('f.five.a', [{ grade: 10, level: 5 }])] },
      { key: 'f.four', title: 'f.four', strand: 'functions', emoji: '📈', needs: ['f.base'], skills: [sk('f.four.a', [{ grade: 10, level: 4 }])] },
    ],
  };
  const whole = unfoldStrand(m, 'functions');
  const five = whole.find(n => n.topicKey === 'f.five');
  assert.deepEqual(five.children, [{ topicKey: 'f.base', copy: false, children: [] }]);
  const functions = studentStrands(m, S(10, [4])).find(s => s.key === 'functions');
  assert.deepEqual(functions.roots, [{ topicKey: 'f.four', copy: false, children: [{ topicKey: 'f.base', copy: false, children: [] }] }]);
});

test('every kept topic is main exactly once', () => {
  const master = committed();
  for (const scope of [S(4), S(8), S(10, [3]), S(11, [4]), S(12, [3, 4, 5])]) {
    const kept = levelTree(master, scope).topics.map(t => t.key);
    const mains = [];
    const walk = nodes => { for (const n of nodes) { if (!n.copy) mains.push(n.topicKey); walk(n.children); } };
    for (const s of studentStrands(master, scope)) walk(s.roots);
    assert.equal(mains.length, new Set(mains).size, `${JSON.stringify(scope)}: a topic is main twice`);
    assert.deepEqual([...mains].sort(), [...kept].sort(), `${JSON.stringify(scope)}: mains differ from the kept topics`);
  }
});

test('strands come in STRANDS order, each with its title', () => {
  const strands = studentStrands(fixture(), S(8));
  assert.deepEqual(strands.map(s => s.key), STRANDS.map(s => s.key));
  assert.deepEqual(strands.map(s => s.title), STRANDS.map(s => s.title));
});

test('grades read as a range for the student', () => {
  const f = fixture();
  assert.equal(gradesText(topicGrades(topicOf(f, 'num.band'), S(8))), 'כיתה ג׳–ד׳');
  assert.equal(gradesText(topicGrades(topicOf(f, 'hs.four'), S(11, [4]))), 'כיתה י׳');
  assert.equal(gradesText(topicGrades(topicOf(f, 'hs.four'), S(11, [5]))), 'כיתה י׳–י״א');
  assert.equal(topicGrades(topicOf(f, 'hs.five'), S(11, [4])), null);
});

test('copies are counted', () => {
  const places = placesCount(studentStrands(fixture(), S(9)));
  assert.equal(places['alg.top'], 2);
  assert.equal(places['num.band'], 1);
});
