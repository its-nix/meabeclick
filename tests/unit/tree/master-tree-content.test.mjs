import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateMasterTree } from '../../../frontend/lib/tree/validate.ts';
import { mergeTemplates } from '../../../scripts/tree/merge.ts';

const root = join(import.meta.dirname, '../../..');
const tree = JSON.parse(readFileSync(join(root, 'templates/tree/master-tree.json'), 'utf8'));

test('the committed master tree is complete', () => {
  assert.deepEqual(validateMasterTree(tree, { complete: true }), []);
});

test('no template skill went missing', () => {
  const dir = join(root, 'templates/plans');
  const templates = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const have = new Set(tree.topics.flatMap(t => t.skills.map(s => s.key)));
  const missing = mergeTemplates(templates).tree.topics.flatMap(t => t.skills.map(s => s.key)).filter(k => !have.has(k));
  assert.deepEqual(missing, []);
});

test('every strand has basic skills below grade 10', () => {
  for (const strand of ['numbers', 'algebra', 'functions', 'geometry', 'data']) {
    const ok = tree.topics.some(t => t.strand === strand
      && t.skills.some(s => s.basic === true && s.placements.some(p => p.grade <= 9)));
    assert.ok(ok, `strand ${strand} has no basic skill below grade 10`);
  }
});

/** The earliest grade a topic is taught at one level; grades 1–9 count for every level. */
const minAt = (t, level) => {
  const grades = t.skills.flatMap(s => s.placements.filter(p => p.grade < 10 || p.level === level).map(p => p.grade));
  return grades.length ? Math.min(...grades) : null;
};

test('needs never point to a topic taught later at the same level', () => {
  const byKey = new Map(tree.topics.map(t => [t.key, t]));
  const late = [];
  for (const t of tree.topics) for (const k of t.needs) for (const level of [3, 4, 5]) {
    const mine = minAt(t, level), theirs = minAt(byKey.get(k), level);
    if (mine !== null && theirs !== null && theirs > mine) late.push(`${t.key} (${mine}) needs ${k} (${theirs}) at ${level} יח״ל`);
  }
  assert.deepEqual(late, []);
});

test('every topic taught before grade 10 is needed by another topic', () => {
  const needed = new Set(tree.topics.flatMap(t => t.needs));
  const dead = tree.topics.filter(t => t.skills.every(s => s.placements.every(p => p.grade <= 9)) && !needed.has(t.key)).map(t => t.key);
  assert.deepEqual(dead, []);
});

test('every strand with high-school topics has a basic high-school skill', () => {
  const missing = ['numbers', 'algebra', 'functions', 'geometry', 'data'].filter(strand => {
    const hs = tree.topics.filter(t => t.strand === strand && t.skills.some(s => s.placements.some(p => p.grade >= 10)));
    return hs.length > 0 && !hs.some(t => t.skills.some(s => s.basic && s.placements.some(p => p.grade >= 10)));
  });
  assert.deepEqual(missing, []);
});

test('no title carries an exam-year exclusion', () => {
  const titles = tree.topics.flatMap(t => [t.title, ...t.skills.map(s => s.title)]);
  assert.deepEqual(titles.filter(s => /מחוץ לחומר/.test(s)), []);
});

test('the exam exclusions moved to examNote', () => {
  const notes = tree.topics.flatMap(t => t.skills.filter(s => s.examNote).map(s => s.key));
  assert.equal(notes.length, 7);
});
