import test from 'node:test';
import assert from 'node:assert/strict';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';

const model = await import('../../src/lib/learning/deck/model.ts');
const {visualAuthoringRules} = await import('../../src/lib/learning/deck/rules.ts');
const {nativeReviewRules} = await import('../../src/lib/learning/deck/review-rules.ts');
const findings = (lesson, rule, options = {}) => {
  const found = [];
  model.visualLessonProblems(lesson, {...options, onFinding: f => { if (!rule || f.rule === rule) found.push(f); }});
  return found;
};

test('the fixture is a clean lesson, so each case below isolates one finding', () => {
  assert.deepEqual(findings(visualDeckFixture()).map(f => f.rule), []);
});

test('presenter-note minutes must add up to the lesson length', () => {
  const lesson = visualDeckFixture();
  lesson.slides[0].presenterNotes.minutes += 1;
  const total = lesson.slides.reduce((t, s) => t + s.presenterNotes.minutes, 0);
  const [finding] = findings(lesson, 'notes_duration', {durationMin: lesson.durationMin});
  assert.equal(finding.path, 'slides');
  assert.match(finding.reason, new RegExp(`sum to ${lesson.durationMin}, found ${total}`));
  // Rendering, delivery and practice validate stored lessons without durationMin; an approved lesson stays valid.
  assert.deepEqual(findings(lesson, 'notes_duration'), []);
  assert.deepEqual(model.visualLessonProblems(lesson), []);
});

test('a malformed ID is reported as malformed, not as a duplicate or as keyboard maths', () => {
  const lesson = visualDeckFixture();
  lesson.tasks[0].id = 't_1';
  const all = findings(lesson);
  const idFindings = all.filter(f => f.path === 'tasks[0].id');
  assert.deepEqual(idFindings.map(f => f.reason), ['Use lowercase Latin letters, digits and hyphens only']);
  assert.deepEqual(all.filter(f => f.rule === 'keyboard_math' || f.rule === 'undelimited_tex'), []);

  const duplicate = visualDeckFixture();
  duplicate.homework[0].id = duplicate.tasks[0].id;
  assert.ok(findings(duplicate, 'task_id').some(f => f.reason === 'Every task ID must be unique'));
  assert.ok(!findings(duplicate, 'task_id').some(f => f.reason === 'Use lowercase Latin letters, digits and hyphens only'));

  const game = visualDeckFixture();
  game.games[0].id = 'Game_1';
  assert.deepEqual(findings(game, 'game_id').map(f => f.reason), ['Use lowercase Latin letters, digits and hyphens only']);

  const slide = visualDeckFixture();
  slide.slides[1].id = 'S1';
  assert.ok(findings(slide, 'slide_id').some(f => f.reason === 'Use lowercase Latin letters, digits and hyphens only'));
});

test('the author is told to mention only pictures the lesson draws, and the reviewer agrees on board sketches', () => {
  const rules = visualAuthoringRules({subject: 'מתמטיקה', level: 'כיתה ח', durationMin: 90, request: 'משוואות ממעלה ראשונה'});
  assert.match(rules, /Every picture you mention must be drawn/);
  assert.match(rules, /probability tree becomes the list of its paths/);
  assert.match(rules, /\\\(P\(A\)\\cdot P\(B\\mid A\)\\\)/);
  assert.doesNotMatch(rules, /בתמונה/);
  assert.match(nativeReviewRules(), /asks the tutor to sketch on the board is a teaching instruction/);
  // Rehearsal 7: the reviewer twice asked for a tree diagram, which the lesson has no way to draw.
  assert.match(nativeReviewRules(), /can draw only partition bars \(fractions\) and the normal-distribution model/);
  assert.match(nativeReviewRules(), /Never request another diagram, including a probability tree, and never report its absence as a finding unless the text claims it is already shown/);
});
