import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';

const model = await import('../../src/lib/learning/deck/model.ts');
const duplicates = (lesson) => {
  const found = [];
  model.visualLessonProblems(lesson, {onFinding: f => { if (f.rule === 'duplicate_option') found.push(f.path); }});
  return found;
};
const choice = (options, answer = 1) => ({kind: 'choice', answer, options});

test('a choice check whose options read the same is a contract finding', () => {
  const clean = visualDeckFixture();
  clean.tasks[0].check = choice([String.raw`\(-5\)`, String.raw`\(5\)`, String.raw`\(-\frac{1}{5}\)`]);
  assert.deepEqual(duplicates(clean), []);

  for (const pair of [['-5', String.raw`\(-5\)`], ['−5', '-5'], ['\u20135', '-5'], ['\u20105', '-5'], ['x = 3', 'x=3'], ['X=3', 'x=3'], [String.raw`\(x+1=5\)`, String.raw`\( x + 1 = 5 \)`]]) {
    const lesson = visualDeckFixture();
    lesson.tasks[0].check = choice([pair[0], '7', pair[1]]);
    assert.deepEqual(duplicates(lesson), ['tasks[0].check.options[2]'], JSON.stringify(pair));
  }
  // Compatibility forms stay distinct: a superscript is not a digit.
  for (const pair of [['x\u00b2', 'x2'], ['2\u00b3', '23']]) {
    const lesson = visualDeckFixture();
    lesson.tasks[0].check = choice([pair[0], '7', pair[1]]);
    assert.deepEqual(duplicates(lesson), [], JSON.stringify(pair));
  }
});

test('the duplicate-option check also covers game rounds and homework', () => {
  const lesson = visualDeckFixture();
  lesson.homework[0].check = choice(['4x+4=20', '4x+1=20', '4x+4=20']);
  assert.deepEqual(duplicates(lesson), ['homework[0].check.options[2]']);
  const games = visualDeckFixture().games;
  games[0].rounds[1].check = choice(['-5', '5', '−5']);
  games[0].rounds[1].model = null;
  assert.ok(model.visualGamesProblems(games, visualDeckFixture().objectives).includes('אפשרות בחירה כפולה'));
});

test('the author is told the reviewer’s recurring checks before writing', async () => {
  const {visualAuthoringRules} = await import('../../src/lib/learning/deck/rules.ts');
  const rules = visualAuthoringRules({subject: 'מתמטיקה', level: 'כיתה ח', durationMin: 45, request: 'משוואות'});
  assert.match(rules, /exactly one defensible correct option, and no two options have the same value/);
  assert.match(rules, /Do not ask for "the first step" or "the next step" when more than one step is mathematically valid/);
  assert.match(rules, /never as the only correct order/);
  assert.match(rules, /no game round or independent task may need a skill[^.]*whose worked example comes later/);
});

test('the reviewer is told the full-explanation control is host-gated, with the exact refusal the host checks', async () => {
  const {nativeReviewRules} = await import('../../src/lib/learning/deck/review-rules.ts');
  const evidence = await readFile(new URL('../../src/lib/server/native-learning/player-evidence.ts', import.meta.url), 'utf8');
  const refusal = 'נסו קודם בעצמכם.';
  assert.ok(evidence.includes(`!=='${refusal}')fail('native_player_privacy')`), 'the host still fails preparation unless the refusal is shown');
  assert.ok(nativeReviewRules().includes(`before an attempt it answers only "${refusal}"`));
  assert.match(nativeReviewRules(), /reveals a hint only on request, so judge whether the hint text discloses the answer/);
});

// Rehearsal 7: after a repair, the reviewer gets only where the earlier findings were (native-preparation-review
// tests pin [{section, position}] and {section: 'lesson'}). It called their missing text a major finding and the
// one repair was already spent, so the lesson ended without reaching the tutor.
test('the pre-lesson reviewer knows repair feedback is position-only on purpose', async () => {
  const {nativeReviewRules, PRE_LESSON_REVIEW_STAGE} = await import('../../src/lib/learning/deck/review-rules.ts');
  const rule = nativeReviewRules().split('\n').find(line => line.includes('feedback entries are markers, not messages'));
  assert.ok(rule, 'the reviewer contract explains feedback markers');
  assert.ok(rule.startsWith(`When context.stage is ${PRE_LESSON_REVIEW_STAGE},`), 'scoped to the pre-lesson review');
  for (const part of ['only the section and position', 'section lesson means the lesson as a whole', 'context.failedChecks',
    'withheld on purpose for privacy', 'set feedbackAddressed by whether the marked items now satisfy every check',
    'Missing feedback text is never a finding, never insufficient evidence, and never a reason to revise or block',
    'A marker is not an ambiguous or unsupported request']) {
    assert.ok(rule.includes(part), part);
  }
});
