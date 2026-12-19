import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRANDS } from '../../../frontend/lib/tree/master.ts';
import { validateMasterTree, findNeedsCycle } from '../../../frontend/lib/tree/validate.ts';

/** A minimal valid tree; each test bends one thing out of shape. */
const good = () => ({
  format: 'meabeclick.master-tree', formatVersion: 1, version: 1, reviewed: null,
  strands: STRANDS.map(s => ({ ...s })),
  topics: [
    { key: 't.a', title: 'פונקציה ריבועית', strand: 'functions', emoji: '🌈', needs: ['t.b'],
      skills: [{ key: 't.a.s1', title: 'גרף', basic: false, placements: [{ grade: 10, level: 4 }] }] },
    { key: 't.b', title: 'משוואה ריבועית', strand: 'algebra', emoji: '🧩', needs: [],
      skills: [{ key: 't.b.s1', title: 'נוסחת השורשים', basic: true, placements: [{ grade: 9 }] }] },
  ],
});
const errorsOf = (tree, opts) => validateMasterTree(tree, opts).join('\n');

test('a well-formed tree has no errors', () => {
  assert.deepEqual(validateMasterTree(good()), []);
});

test('keys are unique across topics and skills', () => {
  const t = good();
  t.topics[1].skills[0].key = 't.a';
  assert.match(errorsOf(t), /duplicate key t\.a/);
});

test('a key must be lowercase ascii', () => {
  const t = good();
  t.topics[0].key = 'T A';
  assert.match(errorsOf(t), /key/);
});

test('needs must name an existing topic, never itself', () => {
  const t = good();
  t.topics[0].needs = ['t.zz'];
  assert.match(errorsOf(t), /unknown topic t\.zz/);
  const u = good();
  u.topics[0].needs = ['t.a'];
  assert.match(errorsOf(u), /needs itself/);
});

test('a needs cycle is reported with its path', () => {
  const t = good();
  t.topics[1].needs = ['t.a'];
  assert.ok(validateMasterTree(t).includes('needs cycle: t.a → t.b → t.a'), errorsOf(t));
});

test('grades 10-12 need a level; lower grades must not have one', () => {
  const t = good();
  t.topics[0].skills[0].placements = [{ grade: 11 }];
  assert.match(errorsOf(t), /level/);
  const u = good();
  u.topics[1].skills[0].placements = [{ grade: 8, level: 4 }];
  assert.match(errorsOf(u), /level/);
  const v = good();
  v.topics[1].skills[0].placements = [{ grade: 13 }];
  assert.match(errorsOf(v), /grade/);
});

test('strands must be exactly the five', () => {
  const t = good();
  t.strands = t.strands.filter(s => s.key !== 'data');
  assert.match(errorsOf(t), /strands/);
});

test('complete mode rejects placeholders and notes', () => {
  const t = good();
  t.topics[0].emoji = '❔';
  assert.doesNotMatch(errorsOf(t), /emoji/);
  assert.match(errorsOf(t, { complete: true }), /emoji/);
  const u = good();
  u.topics[0].notes = ['x'];
  assert.doesNotMatch(errorsOf(u), /notes/);
  assert.match(errorsOf(u, { complete: true }), /notes/);
});

test('reviewed must be null or by+date', () => {
  const t = good();
  t.reviewed = { by: '', date: '2026-1-1' };
  assert.match(errorsOf(t), /reviewed/);
});

test('findNeedsCycle returns null for a DAG', () => {
  assert.equal(findNeedsCycle(good().topics), null);
});

test('an exam entry names a questionnaire of one of the skill\'s levels', () => {
  const t = good();
  t.topics[0].skills[0].exam = [{ questionnaire: '35471', scope: 'excluded', note: 'מחוץ לחומר' }];
  assert.deepEqual(validateMasterTree(t), []);
  t.topics[0].skills[0].exam = [{ questionnaire: '35571', scope: 'excluded', note: 'מחוץ לחומר' }];
  assert.match(errorsOf(t), /35571 is not a questionnaire of this skill's levels/);
  t.topics[0].skills[0].exam = [{ questionnaire: '35471', scope: 'gone', note: '' }];
  assert.match(errorsOf(t), /scope must be excluded or restricted/);
  assert.match(errorsOf(t), /exam note is required/);
});

test('a complete tree has no repeated emoji within a strand', () => {
  const t = good();
  t.topics[1].strand = 'functions';
  t.topics[1].emoji = '🌈';
  assert.match(errorsOf(t, { complete: true }), /emoji 🌈 repeats in strand functions/);
});

test('grades 1 to 6 come in pairs', () => {
  const t = good();
  t.topics[1].skills[0].placements = [{ grade: 3 }];
  assert.match(errorsOf(t), /grade 3 needs grade 4 too/);
  t.topics[1].skills[0].placements = [{ grade: 3 }, { grade: 4 }];
  assert.deepEqual(validateMasterTree(t), []);
});

test('reviewed.date must be a real date', () => {
  const t = good();
  for (const date of ['2026-02-31', '2026-13-01']) {
    t.reviewed = { by: 'Lior', date };
    assert.match(errorsOf(t), /reviewed: .*real YYYY-MM-DD date/);
  }
  t.reviewed = { by: 'Lior', date: '2026-12-19' };
  assert.deepEqual(validateMasterTree(t), []);
});

test('a gloss must not be empty', () => {
  const t = good();
  t.topics[0].skills[0].gloss = ' ';
  assert.match(errorsOf(t), /gloss must not be empty/);
});
