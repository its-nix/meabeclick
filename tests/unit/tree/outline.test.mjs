// The phone's map: the same nodes as the drawn tree, as rows that open one level at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ancestorsOf, visibleRows } from '../../../frontend/lib/tree/outline.ts';

const n = (id, parent, extra = {}) => ({ id, topicKey: `t${id}`, copy: false, column: 0, depth: id.split('.').length - 1, parent, ...extra });
const nodes = [n('0', null), n('0.0', '0'), n('0.0.0', '0.0'), n('0.1', '0'), n('1', null)];
const ids = open => visibleRows(nodes, new Set(open)).map(r => [r.node.id, r.expandable, r.open]);

test('it starts with the main goals and opens one level at a time, in place', () => {
  assert.deepEqual(ids([]), [['0', true, false], ['1', false, false]]);
  assert.deepEqual(ids(['0']), [['0', true, true], ['0.0', true, false], ['0.1', false, false], ['1', false, false]]);
  assert.deepEqual(ids(['0', '0.0']).map(r => r[0]), ['0', '0.0', '0.0.0', '0.1', '1']);
});

test('closing a parent hides everything under it', () => {
  assert.deepEqual(ids(['0.0']).map(r => r[0]), ['0', '1']);
});

test('the way to a goal is every parent above it', () => {
  assert.deepEqual(ancestorsOf(nodes, '0.0.0'), ['0.0', '0']);
  assert.deepEqual(ancestorsOf(nodes, '1'), []);
  assert.deepEqual(ancestorsOf(nodes, 'x'), []);
});
