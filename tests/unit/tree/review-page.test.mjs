import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderReviewPage } from '../../../scripts/tree/review-page.ts';
import { fixture } from './fixtures.mjs';

test('every topic appears with an anchor', () => {
  const tree = JSON.parse(readFileSync(join(import.meta.dirname, '../../../templates/tree/master-tree.json'), 'utf8'));
  const html = renderReviewPage(tree);
  const missing = tree.topics.map(t => t.key).filter(k => !html.includes(`id="topic-${k}"`));
  assert.deepEqual(missing, []);
});

test('titles are HTML-escaped', () => {
  const tree = fixture();
  tree.topics[0].title = 'יח"ל <b>&';
  const html = renderReviewPage(tree);
  assert.ok(html.includes('יח&quot;ל &lt;b&gt;&amp;'));
  assert.ok(!html.includes('<b>&'));
});

test('copies link to their main node', () => {
  const html = renderReviewPage(fixture());
  assert.ok(html.includes('href="#topic-B"'));
});
