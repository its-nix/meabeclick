import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page, problems, value } from '../../../server/lesson-agent/skill/build.mjs';

const sample = readFileSync(new URL('./lesson-activity.sample.js', import.meta.url), 'utf8');
const after = (from, to) => { assert.ok(sample.includes(from), from); return problems(sample.replace(from, () => to)).join('\n'); };

test('an activity with every kind of task passes', () => assert.deepEqual(problems(sample), []));

test('a wrong solution is caught before the tutor sees it', () => {
  assert.match(after('[92]', '[93]'), /task 3: the sides are not equal/);
  assert.match(after("answer: '-1.5'", "answer: '1.5'"), /task 6: answer needs a proof/);
  assert.match(after("proof: '1/2 − 2', ", ''), /task 6: answer needs a proof/);
  assert.match(after('solution: { p: 2, q: -1 }', 'solution: { p: 2, q: 1 }'), /task 5: solution does not reach the goal/);
  assert.match(after('pick: 5', 'pick: 9'), /task 1: the drawing has nothing to tap at 9/);
  assert.match(after('right: 0', 'right: 2'), /task 4: choices must differ/);
});

test('an activity the student only watches is refused', () => {
  assert.match(problems("activity({ title: 'א', minutes: 5, tasks: [{ ask: 'א', steps: [{ say: 'ב' }] }] })").join('\n'), /at least two tasks the student solves/);
});

test('LaTeX and anything from the network are refused', () => {
  assert.match(after("why: '`20 + 8 = 28`'", "why: '$$x$$'"), /LaTeX/);
  assert.match(after("why: '`20 + 8 = 28`'", "why: 'https://example.com'"), /network/);
});

test('the page stands alone and carries the logo inside the card', () => {
  const html = page(sample);
  assert.match(html, /<div class="brand"><svg[\s\S]*?<\/svg><span>meabeclick\.com<\/span><\/div><\/section>/);
  assert.doesNotMatch(html, /<link|<script src|@import|url\(/);
});

test('calculations are read the way they are written', () => {
  assert.equal(value('80 : 10 × 3 − 4'), 20);
  assert.equal(value('x + 3'), null);
});
