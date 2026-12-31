import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { page, problems, value } from '../../../server/lesson-agent/skill/build.mjs';

const sample = readFileSync(new URL('./lesson-activity.sample.js', import.meta.url), 'utf8');
const after = (from, to) => { const changed = sample.replace(from, () => to); assert.notEqual(changed, sample, `${from} is not in the sample`); return problems(changed).join('\n'); };

test('an activity with every kind of task passes', () => assert.deepEqual(problems(sample), []));

test('a wrong solution is caught before the tutor sees it', () => {
  assert.match(after('[92]', '[93]'), /task 3: the sides are not equal/);
  assert.match(after("answer: '-1.5'", "answer: '1.5'"), /task 6: answer needs a proof/);
  assert.match(after("proof: '1/2 − 2', ", ''), /task 6: answer needs a proof/);
  assert.match(after('solution: { p: 2, q: -1 }', 'solution: { p: 2, q: 1 }'), /task 5: solution does not reach the goal/);
  assert.match(after('pick: 5', 'pick: 9'), /task 1: the drawing has nothing to tap at 9/);
  assert.match(after('right: 0', 'right: 2'), /task 4: choices must differ/);
});

test('an explanation has to follow the student', () => {
  assert.match(after('${c1(v.r * 10)} +', '${c1(v.r * 10 + v.c - 13)} +'), /task 2: step 2 is not true/, 'false only when a slider moves');
  assert.match(after("{ name: 'c', label", "{ name: 'z', label: 'z', min: 0, max: 3, start: 0 }, { name: 'c', label"), /moving z never changes the drawing/);
  assert.match(after(/16 \* (t|\(1 - t\))/g, '16'), /nothing moves when a step opens/);
  assert.match(after('perUp: u }', 'perUp: -u }'), /runs away from the finger/);
  assert.match(after('see: { r: 4, c: 13 }', 'see: { r: 4, c: 30 }'), /see must give every slider/);
  assert.match(problems("activity({ title: 'א', minutes: 5, tasks: [{ ask: 'א', steps: [{ say: 'ב' }] }] })").join('\n'), /an explanation needs sliders/);
  assert.match(problems("activity({ title: 'א', minutes: 5, tasks: [{ ask: 'א', fill: '1 + 1 = [2]', hint: 'ב', why: 'ג' }] })").join('\n'), /nothing is explained/);
});

test('a wrong choice needs an answer to that mistake', () => {
  assert.match(after("misses: { '`1/4`': 'אלה שני חלקים מתוך שמונה.' }, ", ''), /misses must answer every wrong choice/);
  assert.match(after('misses: { 1.5:', "misses: { '-1.5':"), /not a wrong answer/);
});

test('LaTeX and anything from the network are refused', () => {
  assert.match(after("why: '`20 + 8 = 28`'", "why: '$$x$$'"), /LaTeX/);
  assert.match(after("why: '`20 + 8 = 28`'", "why: 'https://example.com'"), /network/);
});

test('the page stands alone and carries the logo inside the card', () => {
  const html = page(sample);
  assert.match(html, /<div class="brand"><svg[\s\S]*?<\/svg><span>meabeclick\.com<\/span><\/div><\/section>/);
  new vm.Script(html.match(/<script>([\s\S]*)<\/script>/)[1]);
  assert.doesNotMatch(html, /<link|<script src|@import|url\((?!#)/);
});

test('calculations are read the way they are written', () => {
  assert.equal(value('80 : 10 × 3 − 4'), 20);
  assert.equal(value('x + 3'), null);
});
