import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTree, topicColor } from '../../../frontend/lib/tree/colors.ts';
import { validateMasterTree } from '../../../frontend/lib/tree/validate.ts';
import { fixture, ev } from './tree-fixture.mjs';

const S = (grade, levels = []) => ({ grade, levels });
const c = (scope, events) => computeTree(fixture(), scope, events);
const skill = (t, k) => t.skills[k].color;

test('the fixture is a complete master tree', () => {
  assert.deepEqual(validateMasterTree(fixture(), { complete: true }), []);
});

test('a skill at or below the grade is white and above it gray', () => {
  const t = c(S(8), []);
  for (const k of ['alg.base.a', 'alg.mid.a', 'geo.only.a', 'num.band.a']) assert.equal(skill(t, k), 'white', k);
  for (const k of ['alg.top.a', 'hs.four.a']) assert.equal(skill(t, k), 'gray', k);
  assert.deepEqual(t.skills['alg.base.a'].cause, { kind: 'grade' });
});

test('a band skill is white for both grades of its band', () => {
  assert.equal(skill(c(S(3), []), 'num.band.a'), 'white');
  assert.equal(skill(c(S(4), []), 'num.band.a'), 'white');
  assert.equal(skill(c(S(2), []), 'num.band.a'), 'gray');
});

test('a high-school skill is white only at the student\'s level', () => {
  const t = c(S(11, [4]), []);
  for (const k of ['hs.four.a', 'alg.top.a']) assert.equal(skill(t, k), 'white', k);
  for (const k of ['hs.four.b', 'hs.five.a']) assert.equal(skill(t, k), 'gray', k);
});

test('a topic mark colors its skills but not its gray ones', () => {
  const t = c(S(10, [4]), [ev(1, 'hs.four', 'yellow', 1)]);
  assert.deepEqual(t.skills['hs.four.a'], { color: 'yellow', cause: { kind: 'event', eventId: 1 } });
  assert.equal(skill(t, 'hs.four.b'), 'gray');
  assert.equal(t.topics['hs.four'], 'yellow');
});

test('the newest event decides', () => {
  assert.equal(skill(c(S(8), [ev(1, 'alg.base.a', 'red', 1), ev(2, 'alg.base', 'green', 2)]), 'alg.base.a'), 'green');
  const t = c(S(8), [ev(1, 'alg.base', 'green', 1), ev(2, 'alg.base.a', 'red', 2)]);
  assert.equal(skill(t, 'alg.base.a'), 'red');
  assert.equal(skill(t, 'alg.base.b'), 'green');
});

test('events at the same time apply in id order', () => {
  assert.equal(skill(c(S(8), [ev(2, 'alg.base.a', 'red', 1), ev(1, 'alg.base.a', 'green', 1)]), 'alg.base.a'), 'red');
});

test('a topic\'s color summarizes its skills', () => {
  const cases = [
    [['red', 'green'], 'red'],
    [['yellow', 'green'], 'yellow'],
    [['green', 'gray'], 'green'],
    [['green', 'white'], 'white'],
    [['gray', 'gray'], 'gray'],
    [['white'], 'white'],
  ];
  for (const [skills, topic] of cases) assert.equal(topicColor(skills), topic, skills.join(','));
});

test('green spreads down needs and never over red', () => {
  const t = c(S(9), [ev(1, 'alg.base.a', 'red', 1), ev(2, 'alg.top', 'green', 2)]);
  assert.deepEqual(t.skills['alg.mid.a'], { color: 'green', cause: { kind: 'spread', eventId: 2, fromTopic: 'alg.top' } });
  assert.equal(skill(t, 'alg.base.b'), 'green');
  assert.equal(skill(t, 'alg.base.a'), 'red');
});

test('a skill event that completes its topic spreads green', () => {
  const t = c(S(8), [ev(1, 'alg.mid.a', 'green', 1)]);
  assert.deepEqual(t.skills['alg.base.a'].cause, { kind: 'spread', eventId: 1, fromTopic: 'alg.mid' });
});

test('green does not spread into or through a topic gray for the level', () => {
  const t = c(S(11, [4]), [ev(1, 'hs.four', 'green', 1)]);
  assert.equal(skill(t, 'hs.five.a'), 'gray');
  assert.equal(skill(t, 'geo.only.a'), 'white');
  assert.equal(skill(t, 'alg.top.a'), 'green');
  assert.equal(skill(t, 'alg.base.a'), 'green');
});

test('a later event overrides a spread green', () => {
  assert.equal(skill(c(S(8), [ev(1, 'alg.mid.a', 'green', 1), ev(2, 'alg.base.a', 'red', 2)]), 'alg.base.a'), 'red');
});

test('a red topic hints at the topics it needs that are white or yellow', () => {
  assert.deepEqual(c(S(9), [ev(1, 'alg.top.a', 'red', 1)]).hints, ['alg.mid']);
  assert.deepEqual(c(S(9), [ev(1, 'alg.mid', 'green', 1), ev(2, 'alg.top.a', 'red', 2)]).hints, []);
  assert.deepEqual(c(S(11, [4]), [ev(1, 'hs.four.a', 'red', 1)]).hints, ['alg.top']);
});

test('a mark on one gray skill applies', () => {
  assert.equal(skill(c(S(8), [ev(1, 'alg.top.a', 'green', 1)]), 'alg.top.a'), 'green');
});

test('a topic mark keeps to the skills in scope when it was made', () => {
  const t = c(S(11, [5]), [{ ...ev(1, 'hs.four', 'red', 1), scope: S(10, [5]) }]);
  assert.equal(skill(t, 'hs.four.a'), 'red');
  assert.deepEqual(t.skills['hs.four.b'], { color: 'white', cause: { kind: 'grade' } });
});

test('green spread keeps to the scope when it was made', () => {
  const t = c(S(10, [4, 5]), [{ ...ev(1, 'hs.four', 'green', 1), scope: S(10, [4]) }]);
  assert.equal(skill(t, 'hs.four.a'), 'green');
  assert.equal(skill(t, 'hs.five.a'), 'white');
  assert.equal(skill(t, 'alg.top.a'), 'green');
  const later = c(S(9), [{ ...ev(1, 'alg.mid', 'green', 1), scope: S(8) }]);
  assert.equal(skill(later, 'alg.base.a'), 'green');
  assert.equal(skill(later, 'alg.top.a'), 'white');
});

test('events for unknown keys are listed and not applied', () => {
  assert.deepEqual(c(S(8), [ev(7, 'gone.key', 'green', 1)]).unknownEvents, [7]);
});
