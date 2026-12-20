import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeTemplates } from '../../../scripts/tree/merge.ts';
import { validateMasterTree } from '../../../frontend/lib/tree/validate.ts';

const skill = (key, extra = {}) => ({ key, title: `כותרת ${key}`, requires: [], ...extra });
const template = (id, topics, gradeOf) => ({
  id, version: 1, subject: 'מתמטיקה', track: id, reviewed: null, topics,
  curriculum: {
    placements: Object.entries(
      topics.flatMap(t => t.branches.flatMap(b => b.skills.map(s => s.key)))
        .reduce((acc, key) => { (acc[gradeOf(key)] ??= []).push(key); return acc; }, {}),
    ).map(([grade, skillKeys]) => ({ grade, skillKeys })),
  },
});
const topicOf = (tree, key) => tree.topics.find(t => t.key === key);

test('branches become topics with prefixed keys', () => {
  const { tree } = mergeTemplates([template('math-7', [
    { key: 'alg', title: 'אלגברה', branches: [{ key: 'alg.eq', title: 'משוואות', skills: [skill('alg.eq.linear')] }] },
  ], () => 'כיתה ז')]);
  const t = topicOf(tree, 'g7.alg.eq');
  assert.equal(t.strand, 'algebra');
  assert.equal(t.emoji, '❔');
  assert.deepEqual(t.skills.map(s => s.key), ['g7.alg.eq.linear']);
  assert.deepEqual(t.skills[0].placements, [{ grade: 7 }]);
  assert.equal(t.skills[0].basic, false);
});

test('HS levels merge into one topic with leveled placements', () => {
  const branch = () => [{ key: 'func', title: 'פונקציות', branches: [{ key: 'func.quad', title: 'ריבועית', skills: [skill('func.quad.graph')] }] }];
  const { tree } = mergeTemplates([
    template('math-4u', branch(), () => 'כיתה י'),
    template('math-5u', branch(), () => 'כיתה יא'),
  ]);
  const hs = tree.topics.filter(t => t.key === 'hs.func.quad');
  assert.equal(hs.length, 1);
  assert.deepEqual(hs[0].skills[0].placements, [{ grade: 10, level: 4 }, { grade: 11, level: 5 }]);
});

test('conflicting HS titles leave a note', () => {
  const branch = title => [{ key: 'seq', title: 'סדרות', branches: [{ key: 'seq.arith', title, skills: [skill('seq.arith.n')] }] }];
  const { tree } = mergeTemplates([
    template('math-5u', branch('ב'), () => 'כיתה יא'),
    template('math-4u', branch('א'), () => 'כיתה יא'),
  ]);
  const t = topicOf(tree, 'hs.seq.arith');
  assert.equal(t.title, 'א');
  assert.ok(t.notes.includes('title in math-5u: "ב"'), JSON.stringify(t.notes));
});

test('cross-topic requires become needs; same-topic requires do not', () => {
  const { tree } = mergeTemplates([template('math-8', [{
    key: 'alg', title: 'אלגברה', branches: [
      { key: 'alg.a', title: 'א', skills: [skill('alg.a.1'), skill('alg.a.2', { requires: ['alg.a.1'] })] },
      { key: 'alg.b', title: 'ב', skills: [skill('alg.b.1', { requires: ['alg.a.2', 'alg.b.0'] }), skill('alg.b.0')] },
    ],
  }], () => 'כיתה ח')]);
  assert.deepEqual(topicOf(tree, 'g8.alg.a').needs, []);
  assert.deepEqual(topicOf(tree, 'g8.alg.b').needs, ['g8.alg.a']);
});

test('a dangling foundation ref becomes a topic note', () => {
  const { tree } = mergeTemplates([template('math-9', [{
    key: 'geo', title: 'גאומטריה', branches: [{ key: 'geo.t', title: 'משולשים', skills: [skill('geo.t.1', { foundationRequires: ['math-9:nope'] })] }],
  }], () => 'כיתה ט')]);
  const t = topicOf(tree, 'g9.geo.t');
  assert.ok(t.notes.includes('foundation ref not found: math-9:nope'), JSON.stringify(t.notes));
  assert.deepEqual(t.needs, []);
});

test('a topic-level cycle is broken with a note', () => {
  // Skill links a.1 → b.1 → a.2 have no cycle, but as topics a ↔ b they do.
  // Edges are added in (needing key, needed key) order; the one that would
  // close the cycle is dropped and noted.
  const { tree } = mergeTemplates([template('math-8', [{
    key: 'alg', title: 'אלגברה', branches: [
      { key: 'alg.a', title: 'א', skills: [skill('alg.a.1'), skill('alg.a.2', { requires: ['alg.b.1'] })] },
      { key: 'alg.b', title: 'ב', skills: [skill('alg.b.1', { requires: ['alg.a.1'] })] },
    ],
  }], () => 'כיתה ח')]);
  const a = topicOf(tree, 'g8.alg.a'), b = topicOf(tree, 'g8.alg.b');
  assert.deepEqual(a.needs, ['g8.alg.b']);
  assert.deepEqual(b.needs, []);
  assert.ok(b.notes.includes('needs g8.alg.a dropped: it would close a cycle'), JSON.stringify(b.notes));
  assert.deepEqual(validateMasterTree(tree), []);
});

const real = () => {
  const dir = join(import.meta.dirname, '../../../templates/plans');
  return readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')));
};
const PREFIX = { 'math-1-2': 'g1-2', 'math-3-4': 'g3-4', 'math-5-6': 'g5-6', 'math-7': 'g7', 'math-8': 'g8', 'math-9': 'g9', 'math-3u': 'hs', 'math-4u': 'hs', 'math-5u': 'hs' };

test('merge keeps every template skill exactly once', () => {
  const templates = real();
  const expected = new Set(templates.flatMap(t => t.topics.flatMap(x => x.branches.flatMap(b => b.skills.map(s => `${PREFIX[t.id]}.${s.key}`)))));
  const out = mergeTemplates(templates).tree.topics.flatMap(t => t.skills.map(s => s.key));
  assert.equal(out.length, new Set(out).size, 'an output skill key repeats');
  assert.deepEqual(new Set(out), expected);
});

test('the real merge validates (draft mode)', () => {
  assert.deepEqual(validateMasterTree(mergeTemplates(real()).tree), []);
});

test('the report keeps every template title for a key', () => {
  const branch = (title, skillTitle) => [{ key: 'seq', title: 'סדרות', branches: [{ key: 'seq.arith', title, skills: [skill('seq.arith.n', { title: skillTitle })] }] }];
  const { report } = mergeTemplates([
    template('math-5u', branch('ב', 'ש2'), () => 'כיתה יא'),
    template('math-4u', branch('א', 'ש1'), () => 'כיתה יא'),
    template('math-3u', branch('א', 'ש1'), () => 'כיתה יא'),
  ]);
  assert.deepEqual(report.titles['hs.seq.arith'], ['א', 'ב']);
  assert.deepEqual(report.titles['hs.seq.arith.n'], ['ש1', 'ש2']);
});
