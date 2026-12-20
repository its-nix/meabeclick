import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fillPrompt, GAME_PLACEHOLDERS, GAME_PROMPT, HOMEWORK_PLACEHOLDERS, HOMEWORK_PROMPT, problemsBlock,
} from '../../../../frontend/lib/server/practice/prompts.ts';
import { gameSkills, homeworkSkills, reportMarks } from '../../../../frontend/lib/server/practice/selection.ts';
import { readStudentTree, recordTreeEvents } from '../../../../frontend/lib/server/tree-store.ts';
import { fixture } from '../tree-fixture.mjs';
import { loopDb } from '../tutor/loop-fixture.mjs';

/** A grade-8 student whose report 1 marked these nodes; extra events come after it. */
function marked(marks, { master = fixture(), extra = [] } = {}) {
  const s = loopDb({ master });
  recordTreeEvents(s.db, s.studentId, master, marks.map(([nodeKey, color]) => ({
    nodeKey, color, source: 'report', actorTutorId: s.tutorId, ref: 'report:1', at: '2026-12-19T09:00:00.000Z',
  })));
  if (extra.length) {
    recordTreeEvents(s.db, s.studentId, master, extra.map(([nodeKey, color]) => ({
      nodeKey, color, source: 'override', actorTutorId: s.tutorId, ref: null, at: '2026-12-19T09:30:00.000Z',
    })));
  }
  return { master, tree: readStudentTree(s.db, s.studentId, master), marks: reportMarks(s.db, 1) };
}

test('games come from basic skills under red, then yellow, then what they build on', () => {
  const master = fixture();
  master.topics.find(t => t.key === 'alg.base').skills[0].basic = false;
  const m = marked([['alg.base.b', 'yellow'], ['alg.mid', 'red']], { master });
  assert.deepEqual(m.marks, [{ nodeKey: 'alg.base.b', color: 'yellow' }, { nodeKey: 'alg.mid', color: 'red' }]);
  assert.deepEqual(gameSkills(m.master, m.tree, m.marks, new Set()), ['alg.mid.a', 'alg.base.b']);
});

test('at most three games, never a gray, green or already open skill', () => {
  const many = marked([['alg.top', 'red'], ['hs.four', 'red'], ['geo.only', 'red'], ['dat.only', 'red'], ['alg.base', 'yellow']]);
  const keys = gameSkills(many.master, many.tree, many.marks, new Set());
  assert.equal(keys.length, 3);
  assert.deepEqual(keys, ['geo.only.a', 'dat.only.a', 'alg.base.a']);
  assert.ok(!keys.includes('hs.four.a'));
  const green = marked([['alg.mid', 'red'], ['alg.base', 'yellow']], { extra: [['alg.mid.a', 'green']] });
  assert.ok(!gameSkills(green.master, green.tree, green.marks, new Set()).includes('alg.mid.a'));
  const open = marked([['alg.mid', 'red']]);
  assert.deepEqual(gameSkills(open.master, open.tree, open.marks, new Set(['alg.mid.a'])), ['alg.base.a', 'alg.base.b']);
});

test('a report without yellow or red marks makes no games', () => {
  const m = marked([['alg.base', 'green']]);
  assert.deepEqual(gameSkills(m.master, m.tree, m.marks, new Set()), []);
});

test('homework takes every marked node', () => {
  const m = marked([['alg.mid', 'green'], ['alg.base.a', 'red']]);
  assert.deepEqual(homeworkSkills(m.master, m.tree, m.marks), ['alg.base.a', 'alg.mid.a']);
  const gray = marked([['alg.base', 'yellow'], ['hs.four', 'red']]);
  assert.deepEqual(homeworkSkills(gray.master, gray.tree, gray.marks), ['alg.base.a', 'alg.base.b']);
});

test('the prompts use their placeholders and no other', () => {
  const names = t => [...t.matchAll(/\{\{(\w+)\}\}/g)].map(x => x[1]);
  for (const [template, list] of [[GAME_PROMPT, GAME_PLACEHOLDERS], [HOMEWORK_PROMPT, HOMEWORK_PLACEHOLDERS]]) {
    for (const p of list) assert.ok(template.includes(`{{${p}}}`), p);
    for (const p of names(template)) assert.ok(list.includes(p), p);
    assert.ok(!template.includes('{{rules}}'));
    assert.ok(template.includes('Never use single $ signs.'));
    assert.ok(template.includes('Use no person\'s name, school, city'));
  }
  assert.throws(() => fillPrompt('{{nope}}', {}), /unknown placeholder nope/);
  assert.equal(fillPrompt('a {{x}} b', { x: '{{y}}' }), 'a {{y}} b');
  assert.equal(problemsBlock([]), '');
  assert.equal(problemsBlock(['personal-details', 'round 1: bad']),
    "The previous answer was refused for these reasons. Fix every one:\n- It used a person's name. Use no names at all.\n- round 1: bad");
});
