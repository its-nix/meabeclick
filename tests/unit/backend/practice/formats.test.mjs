import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gameProblems, homeworkProblems, mathTextProblem, playableProblems, serializeLibraryFile,
} from '../../../../frontend/lib/practice/formats.ts';
import { personalNameFound } from '../../../../frontend/lib/practice/personal.ts';
import { fixture } from '../tree-fixture.mjs';
import { gameFile, homeworkFile, quizContent } from './fixtures.mjs';

const m = fixture();
const hw = change => { const f = homeworkFile(); change(f); return homeworkProblems(f, m); };
const game = change => { const f = gameFile(); change(f); return gameProblems(f, m); };

test('the fixtures are valid', () => {
  assert.deepEqual(homeworkProblems(homeworkFile(), m), []);
  assert.deepEqual(gameProblems(gameFile(), m), []);
  assert.deepEqual(playableProblems(gameFile()), []);
});

test('a homework file must match the spec\'s format', () => {
  const cases = {
    'formatVersion 2': f => { f.formatVersion = 2; },
    'id hw-123': f => { f.id = 'hw-123'; },
    'extra key': f => { f.student = 'x'; },
    'question id q0': f => { f.questions[0].id = 'q0'; },
    'two q1': f => { f.questions[1].id = 'q1'; },
    'unknown skill': f => { f.questions[0].skills = ['nope']; f.tags.skills.push('nope'); },
    'skill missing from tags': f => { f.tags.skills = ['alg.mid.a', 'alg.base.a']; },
    'levels at grade 8': f => { f.tags.levels = [5]; },
    'difficulty 4': f => { f.tags.difficulty = 4; },
    'nine questions': f => { f.questions = Array.from({ length: 9 }, (_, i) => ({ id: `q${i + 1}`, prompt: 'שאלה', skills: ['alg.mid.a'] })); },
    'long prompt': f => { f.questions[0].prompt = 'א'.repeat(1501); },
  };
  for (const [name, change] of Object.entries(cases)) assert.ok(hw(change).length > 0, name);
});

test('formulas use the renderer\'s notation', () => {
  assert.equal(mathTextProblem('\\(x+1\\)', 100), null);
  assert.equal(mathTextProblem('$x$', 100), 'math');
  assert.equal(mathTextProblem('\\(\\frac{1}\\)', 100), 'math');
  assert.equal(mathTextProblem('  ', 100), 'empty');
  assert.equal(mathTextProblem('אבג', 2), 'long');
});

test('a game must be a valid game of its kind', () => {
  const cases = {
    'nine rounds': f => { f.content.rounds = f.content.rounds.slice(0, 9); },
    'choice answer out of range': f => { f.content.rounds[0].check.answer = 3; },
    'equal options': f => { f.content.rounds[0].check.options = ['\\(2\\)', '2', '\\(4\\)']; },
    'descending difficulty': f => { f.content.rounds[0].difficulty = 3; },
    'objective x': f => { f.content.rounds[2].objectiveId = 'x'; },
    'two tag skills': f => { f.tags.skills = ['alg.mid.a', 'alg.base.a']; f.tags.topics = ['alg.mid', 'alg.base']; },
    'tag kind differs': f => { f.tags.kind = 'axis'; },
  };
  for (const [name, change] of Object.entries(cases)) assert.ok(game(change).length > 0, name);
});

test('only quiz games with checked answers are playable here', () => {
  assert.ok(playableProblems(gameFile({ kind: 'axis' })).length > 0);
  const f = gameFile();
  f.content.rounds[3].grading = 'tutor-review';
  assert.ok(playableProblems(f).length > 0);
});

test('the student\'s name is found however it is written', () => {
  const names = { firstName: 'דנה', lastName: 'בר-לב' };
  for (const text of ['שאלה של דנה', 'לדנה יש 3 תפוחים', 'ודָנָה', 'משפחת לב']) assert.equal(personalNameFound(text, names), true, text);
  assert.equal(personalNameFound('DANA has', { firstName: 'Dana', lastName: 'Cohen' }), true);
});

test('other words are not names', () => {
  assert.equal(personalNameFound('דנהלה', { firstName: 'דנה', lastName: 'כהן' }), false);
  assert.equal(personalNameFound('אופנה', { firstName: 'אופ', lastName: 'כהן' }), false);
  assert.equal(personalNameFound('א ב ג', { firstName: 'א', lastName: 'ב' }), false);
});

test('serialized files are stable', () => {
  const f = gameFile({ content: quizContent() });
  assert.equal(new TextDecoder().decode(serializeLibraryFile(f)), JSON.stringify(f, null, 2) + '\n');
});
