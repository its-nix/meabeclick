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

test('other template titles are shown, the current one is not repeated', () => {
  const tree = fixture();
  tree.topics[0].title = 'שם נבחר';
  const html = renderReviewPage(tree, { templateTitles: { A: ['שם נבחר', 'שם אחר'], 'A.s': ['A'] } });
  assert.ok(html.includes('שם אחר'));
  assert.equal(html.split('שם נבחר').length - 1, 1);
  assert.ok(!html.includes('שמות בתבניות: A<'));
});

test('exam entries are shown with their level and questionnaire', () => {
  const tree = fixture();
  tree.topics[0].skills[0].exam = [{ questionnaire: '35571', scope: 'excluded', note: 'סדרה חשבונית מחוץ לחומר.' }];
  const html = renderReviewPage(tree);
  assert.ok(html.includes('5 יח״ל · שאלון 35571 · מחוץ לחומר: סדרה חשבונית מחוץ לחומר.'));
});

test('a topic row shows its exam levels', () => {
  const html = renderReviewPage(fixture());
  assert.match(html, /<span class="grade">כיתה יא · 5 יח״ל<\/span>/);
});

test('a template title that differs only by its exam exclusion is not shown as another name', () => {
  const tree = fixture();
  tree.topics[0].skills[0].title = 'ריצופים';
  const html = renderReviewPage(tree, { templateTitles: { 'A.s': ['ריצופים (כיתה י׳, מחוץ לחומר לשאלון 35371 בתשפ״ז)'] } });
  assert.ok(!html.includes('class="alt"'));
});
