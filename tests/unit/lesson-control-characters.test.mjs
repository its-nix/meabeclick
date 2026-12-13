import test from 'node:test';
import assert from 'node:assert/strict';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';

const controls = (lesson) => {
  const found = [];
  return {problems: m.visualLessonProblems(lesson, {onFinding: f => { if (f.rule === 'control_character') found.push(f); }}), found};
};
let m;
test.before(async () => { m = await import('../../src/lib/learning/deck/model.ts'); });

test('a control character anywhere in a lesson is a contract finding at its field path', () => {
  assert.deepEqual(controls(visualDeckFixture()).found, []);

  const prose = visualDeckFixture();
  prose.slides[1].prompt = 'מאורע \u0000 ומאורע';
  assert.deepEqual(controls(prose).found, [{rule: 'control_character', path: 'slides[1].prompt', reason: 'Remove control characters from text'}]);

  // Equation text is exempt from the prose TeX check, but not from this one.
  const equation = visualDeckFixture();
  equation.slides[1].blocks[0] = {type: 'equation', text: 'P(\u0000)=\\frac{1}{2}', model: null, sourceId: null, reveal: 0};
  assert.ok(controls(equation).found.some(f => f.path === 'slides[1].blocks[0].text'));

  const game = visualDeckFixture();
  game.games[0].rounds[2].prompt += '\u0007';
  assert.ok(controls(game).found.some(f => f.path === 'games[0].rounds[2].prompt'));
  assert.ok(m.visualGamesProblems(game.games, game.objectives).some(x => x.includes('תו בקרה')));
  assert.deepEqual(m.visualGamesProblems(visualDeckFixture().games, visualDeckFixture().objectives).filter(x => x.includes('תו בקרה')), []);
});

test('ordinary whitespace is not a control-character finding, and findings stay bounded', () => {
  const spaced = visualDeckFixture();
  spaced.slides[1].prompt = 'שורה ראשונה\nשורה\tשנייה\r\n';
  assert.deepEqual(controls(spaced).found, []);

  const many = visualDeckFixture();
  for (const task of many.tasks) task.prompt += '\u0000';
  for (const slide of many.slides) slide.prompt += '\u0000';
  assert.equal(controls(many).found.length, 8);
});
