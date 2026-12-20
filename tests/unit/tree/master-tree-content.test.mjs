import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateMasterTree } from '../../../frontend/lib/tree/validate.ts';
import { mergeTemplates } from '../../../scripts/tree/merge.ts';

const root = join(import.meta.dirname, '../../..');
const tree = JSON.parse(readFileSync(join(root, 'templates/tree/master-tree.json'), 'utf8'));
const plans = join(root, 'templates/plans');
const templates = readdirSync(plans).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(plans, f), 'utf8')));
const PREFIX = { 'math-1-2': 'g1-2', 'math-3-4': 'g3-4', 'math-5-6': 'g5-6', 'math-7': 'g7', 'math-8': 'g8', 'math-9': 'g9', 'math-3u': 'hs', 'math-4u': 'hs', 'math-5u': 'hs' };
const LEVEL = { 'math-3u': 3, 'math-4u': 4, 'math-5u': 5 };
const byKey = new Map(tree.topics.map(t => [t.key, t]));
const skillByKey = new Map(tree.topics.flatMap(t => t.skills.map(s => [s.key, s])));
const topicOfSkill = new Map(tree.topics.flatMap(t => t.skills.map(s => [s.key, t.key])));
const reaches = (from, to) => {
  const stack = [from], seen = new Set();
  while (stack.length) { const k = stack.pop(); if (k === to) return true; if (seen.has(k)) continue; seen.add(k); stack.push(...byKey.get(k).needs); }
  return false;
};
/** Every same-template `requires` and cross-template `foundationRequires` link, as tree skill keys. */
const templateLinks = () => templates.flatMap(t => t.topics.flatMap(top => top.branches.flatMap(b => b.skills.flatMap(s => [
  ...(s.requires ?? []).map(r => ({ id: t.id, from: `${PREFIX[t.id]}.${s.key}`, to: `${PREFIX[t.id]}.${r}` })),
  ...(s.foundationRequires ?? []).map(ref => { const [id, k] = ref.split(':'); return { id: t.id, from: `${PREFIX[t.id]}.${s.key}`, to: `${PREFIX[id]}.${k}` }; }),
]))));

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

test('every template prerequisite stays reachable through needs', () => {
  const lost = templateLinks().filter(l => skillByKey.has(l.to))
    .filter(l => !reaches(topicOfSkill.get(l.from), topicOfSkill.get(l.to)))
    .map(l => `${l.from} requires ${l.to} (${l.id})`);
  assert.deepEqual([...new Set(lost)], []);
});

test('no skill requires a skill taught later at the same level', () => {
  const minAtLevel = (key, level) => Math.min(...skillByKey.get(key).placements.filter(p => p.level === level).map(p => p.grade));
  const late = templateLinks().filter(l => l.id.endsWith('u') && skillByKey.has(l.to) && l.to.startsWith('hs.'))
    .filter(l => minAtLevel(l.to, LEVEL[l.id]) > minAtLevel(l.from, LEVEL[l.id]))
    .map(l => `${l.from} requires later ${l.to} (${l.id})`);
  assert.deepEqual(late, []);
});

test('the hint paths a tutor expects exist', () => {
  const expected = [
    ['hs.calc.second', 'hs.calc.investigate'], ['hs.calc.second', 'hs.calc.rules'],
    ['hs.func.explog', 'hs.func.basics'], ['hs.func.explog', 'g9.alg.expr'], ['hs.models.growth', 'g9.alg.expr'],
    ['hs.models.linear', 'g8.alg.func'], ['hs.models.linear', 'g8.alg.eq'],
    ['hs.models.quad', 'g9.func.quad'], ['hs.models.quad', 'g9.alg.eq'], ['hs.complex.algebraic', 'g9.alg.eq'],
    ['hs.calc.trig', 'hs.calc.investigate'], ['g3-4.num.ops34', 'g1-2.num.muldiv12'],
    ['g5-6.geo.area', 'g3-4.geo.measure34'], ['g7.alg.eq', 'g5-6.frac.muldiv'], ['g9.alg.eq', 'g5-6.frac.muldiv'],
  ];
  assert.deepEqual(expected.filter(([a, b]) => !reaches(a, b)).map(([a, b]) => `${a} should reach ${b}`), []);
  // Green spreads down needs: knowing exp/log derivatives says nothing about word-problem extrema.
  assert.ok(!reaches('hs.calc.explog', 'hs.calc.extrema'), 'hs.calc.explog must not reach hs.calc.extrema');
});

test('topic titles are unique within a strand', () => {
  const seen = new Map(), dup = [];
  for (const t of tree.topics) { const k = `${t.strand}|${t.title}`; if (seen.has(k)) dup.push(`${seen.get(k)} / ${t.key}: ${t.title}`); else seen.set(k, t.key); }
  assert.deepEqual(dup, []);
});

test('every strand has a basic skill at every exam level it teaches', () => {
  const missing = [];
  for (const strand of ['numbers', 'algebra', 'functions', 'geometry', 'data']) for (const level of [3, 4, 5]) {
    const skills = tree.topics.filter(t => t.strand === strand).flatMap(t => t.skills).filter(s => s.placements.some(p => p.level === level));
    if (skills.length && !skills.some(s => s.basic)) missing.push(`${strand} at ${level} יח״ל`);
  }
  assert.deepEqual(missing, []);
});

test('no basic skill is a word problem', () => {
  const words = tree.topics.flatMap(t => t.skills).filter(s => s.basic && /שאלות מילוליות|שאלות כלכליות|בעיות|בהקשר/.test(s.title)).map(s => s.key);
  assert.deepEqual(words, []);
});

test('every template exam restriction is on its skill', () => {
  const missing = templates.flatMap(t => (t.curriculum?.examRestrictions ?? [])
    .filter(r => !(skillByKey.get(`${PREFIX[t.id]}.${r.skillKey}`)?.exam ?? []).some(e => e.questionnaire === r.questionnaire && e.scope === r.scope))
    .map(r => `${PREFIX[t.id]}.${r.skillKey} ${r.questionnaire}`));
  assert.deepEqual(missing, []);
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


test('the master tree is signed off', () => {
  assert.notEqual(tree.reviewed, null);
});
