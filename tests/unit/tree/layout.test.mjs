// Laying out one strand's display tree on a grid: leaves in columns, parents centered, roots on top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unfoldStrand } from '../../../frontend/lib/tree/unfold.ts';
import { focusNode, layoutStrand } from '../../../frontend/lib/tree/layout.ts';
import { studentStrands } from '../../../frontend/lib/tree/student-view.ts';
import { fixture } from './fixtures.mjs';

const S = (grade, levels = []) => ({ grade, levels });

test('a strand is laid out leaves first, parents centered over their children', () => {
  const layout = layoutStrand(unfoldStrand(fixture(), 'functions'));
  assert.equal(layout.columns, 2);
  assert.equal(layout.rows, 3);
  assert.deepEqual(layout.nodes, [
    { id: '0', topicKey: 'A', copy: false, column: 0.5, depth: 0, parent: null },
    { id: '0.0', topicKey: 'B', copy: false, column: 0, depth: 1, parent: '0' },
    { id: '0.0.0', topicKey: 'D', copy: true, column: 0, depth: 2, parent: '0.0' },
    { id: '0.1', topicKey: 'C', copy: false, column: 1, depth: 1, parent: '0' },
    { id: '0.1.0', topicKey: 'B', copy: true, column: 1, depth: 2, parent: '0.1' },
  ]);
});

test('an empty strand has an empty layout', () => {
  assert.deepEqual(layoutStrand([]), { nodes: [], columns: 0, rows: 0 });
});

test('lines never cross on the real tree', () => {
  const master = JSON.parse(readFileSync(join(import.meta.dirname, '../../../templates/tree/master-tree.json'), 'utf8'));
  for (const scope of [S(4), S(8), S(10, [3]), S(11, [4]), S(12, [3, 4, 5])]) {
    for (const strand of studentStrands(master, scope)) {
      const { nodes } = layoutStrand(strand.roots);
      const where = `${strand.key} ${JSON.stringify(scope)}`;
      const cells = new Set(nodes.map(n => `${n.column}:${n.depth}`));
      assert.equal(cells.size, nodes.length, `${where}: two nodes share a cell`);
      const byId = new Map(nodes.map(n => [n.id, n]));
      const depths = new Map();
      for (const n of nodes) if (n.parent !== null) (depths.get(n.depth) ?? depths.set(n.depth, []).get(n.depth)).push(n);
      for (const [depth, row] of depths) {
        const parents = row.sort((a, b) => a.column - b.column).map(n => byId.get(n.parent).column);
        for (let i = 1; i < parents.length; i++) assert.ok(parents[i] >= parents[i - 1], `${where}: lines cross at depth ${depth}`);
      }
    }
  }
});

test('focus picks the shallowest bubble at the grade', () => {
  const layout = layoutStrand(unfoldStrand(fixture(), 'functions'));
  assert.equal(focusNode(layout, k => k === 'B' || k === 'C'), '0.0');
  assert.equal(focusNode(layout, () => false), null);
  assert.equal(focusNode(layout, k => k === 'D'), null, 'a copy is never the focus');
});
