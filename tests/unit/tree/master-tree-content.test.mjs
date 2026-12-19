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
