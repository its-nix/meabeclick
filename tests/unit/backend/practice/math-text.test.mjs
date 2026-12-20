import test from 'node:test';
import assert from 'node:assert/strict';
import { mathText } from '../../../../frontend/lib/math-text.ts';
import { formulaRuns } from '../../../../frontend/lib/bidi.ts';

test('inline and display formulas render with KaTeX', () => {
  const html = mathText('פתרו \\(x^2=4\\)');
  assert.ok(html.includes('class="katex"'));
  assert.ok(html.includes('dir="ltr"'));
  assert.ok(html.includes('פתרו'));
  assert.ok(mathText('\\[x\\]').includes('katex-display'));
});

test('a broken formula is marked, never thrown', () => {
  let seen = null;
  const html = mathText('\\(\\frac{1}\\)', e => (seen = e));
  assert.ok(html.includes('data-math-error'));
  assert.ok(seen);
});

test('prose is escaped', () => {
  // A Latin letter becomes its own left-to-right run, so the plain check uses Hebrew inside the brackets.
  assert.equal(mathText('<ש>'), '&lt;ש&gt;');
  assert.ok(!mathText('<b>').includes('<b>'));
});

test('a formula in Hebrew prose is one left-to-right run', () => {
  assert.deepEqual(formulaRuns('א. 8-x-3=5-x'), [{ text: 'א. ', ltr: false }, { text: '8-x-3=5-x', ltr: true }]);
});
