import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STRANDS } from '../../../frontend/lib/tree/master.ts';
import { unfoldStrand } from '../../../frontend/lib/tree/unfold.ts';
import { fixture } from './fixtures.mjs';


test('shared needs unfold once and fold elsewhere', () => {
  assert.deepEqual(unfoldStrand(fixture(), 'functions'), [
    { topicKey: 'A', copy: false, children: [
      { topicKey: 'B', copy: false, children: [{ topicKey: 'D', copy: true, children: [] }] },
      { topicKey: 'C', copy: false, children: [{ topicKey: 'B', copy: true, children: [] }] },
    ] },
  ]);
});

test('every strand topic is main exactly once', () => {
  const tree = JSON.parse(readFileSync(join(import.meta.dirname, '../../../templates/tree/master-tree.json'), 'utf8'));
  for (const { key: strand } of STRANDS) {
    const mains = [];
    const walk = nodes => { for (const n of nodes) { if (!n.copy) mains.push(n.topicKey); walk(n.children); } };
    walk(unfoldStrand(tree, strand));
    const inStrand = tree.topics.filter(t => t.strand === strand).map(t => t.key);
    assert.equal(mains.length, new Set(mains).size, `${strand}: a topic is main twice`);
    assert.deepEqual(new Set(mains), new Set(inStrand), `${strand}: main nodes differ from the strand's topics`);
  }
});

test('a strand with no topics unfolds to nothing', () => {
  assert.deepEqual(unfoldStrand(fixture(), 'data'), []);
});
