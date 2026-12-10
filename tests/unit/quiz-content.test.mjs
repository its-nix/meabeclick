import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {treeFixture, poolFixture} from './quiz-fixtures.mjs';

process.env.DB_PATH = ':memory:';
const {quizContentFiles, loadQuizFile} = await import('../../src/lib/server/quiz/content.ts');
const {quizNote, validateQuizContent} = await import('../../src/lib/server/quiz/validate.ts');

test('every shipped quiz file loads and validates', () => {
  const shipped = readdirSync(new URL('../../src/lib/server/quiz-trees/', import.meta.url))
    .filter(name => name !== '.gitkeep').sort();
  const discovered = quizContentFiles();
  assert.deepEqual(discovered.map(file => basename(file)), shipped);
  for (const file of discovered) assert.match(loadQuizFile(file).hash, /^[0-9a-f]{64}$/, file);
});

test('validated file cache is deeply immutable and revalidates edits to the same path', t => {
  const dir = mkdtempSync(join(tmpdir(), 'quiz-content-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const path = join(dir, 'derivatives.v1.json');
  const tree = treeFixture();
  const original = JSON.stringify(tree);
  const write = (value, seconds) => {
    writeFileSync(path, value);
    utimesSync(path, seconds, seconds);
  };
  write(original, 1_800_000_000);
  const loaded = loadQuizFile(path);
  assert.equal(loadQuizFile(path), loaded);
  assert.throws(() => { loaded.hash = ''; }, TypeError);
  assert.throws(() => { loaded.content.nodes[tree.start].options[0].text = 'changed'; }, TypeError);
  assert.throws(() => loaded.content.topicRefs.push('unknown'), TypeError);

  const options = tree.nodes[tree.start].options;
  options[1].text = options[0].text;
  const edited = JSON.stringify(tree);
  assert.equal(Buffer.byteLength(edited), Buffer.byteLength(original));
  write(edited, 1_800_000_001);
  assert.throws(() => loadQuizFile(path), /duplicate/);
  write(original, 1_800_000_002);
  const restored = loadQuizFile(path);
  assert.equal(restored.hash, loaded.hash);
  write(original + '\n', 1_800_000_002);
  assert.notEqual(loadQuizFile(path), restored);
  rmSync(path);
  assert.throws(() => loadQuizFile(path), {code:'ENOENT'});
});

test('phone notes strip direction marks and keep joiners, prose and phone numbers', () => {
  const marks = '\u200b\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\ufeff';
  const note = 'Mr.Cohen said להתקשר ל־050-000-0000 👩‍👧 a\u200cb';
  assert.equal(quizNote(marks + note + marks), note);
  assert.equal(quizNote('א'.repeat(500) + marks), 'א'.repeat(500));
  for (const text of ['example.com', 'example.co.il', 'user@example.com', 'https://example.test', 'some-site.xyz/path', `exam${marks}ple.com`]) {
    assert.throws(() => quizNote(text), /invalid-note/, text);
  }
  for (const joiner of ['\u200c', '\u200d']) {
    const pool = poolFixture();
    pool.questions[0].prompt += joiner;
    assert.throws(() => validateQuizContent(pool, 'generic.v1.json'), /invisible/);
  }
});

test('tree validator checks schema, graph, entry eligibility, outcome coverage and text', () => {
  const validate = tree => validateQuizContent(tree, 'derivatives.v1.json');
  assert.doesNotThrow(() => validate(treeFixture()));
  assert.throws(() => validateQuizContent(treeFixture(), 'derivatives.v01.json'), /file name/);
  assert.throws(() => validate(null), /must be an object/);
  const cases = [
    [t => t.version++, /version/],
    [t => t.id = 'other', /file/],
    [t => t.start = 'missing', /start/],
    [t => t.grades = ['11'], /grade/],
    [t => t.topicRefs.push('unknown'), /template/],
    [t => t.nodes[t.start].skillRef = 'math-5u:calc.rules.power', /bare skill/],
    [t => t.nodes[t.start].skillRef = 'calc.second.inflection', /bare skill/],
    [t => t.nodes[t.start].extra = true, /unknown key/],
    [t => t.nodes[t.start].prompt = 'x + 1?', /Hebrew/],
    [t => t.nodes[t.start].prompt = 'מה זה f\' כאן?', /Latin letter/],
    [t => t.nodes[t.start].prompt = 'מה זה? https://example.test', /link/],
    [t => t.nodes[t.start].prompt = 'מה זה? <b>א</b>', /HTML/],
    [t => t.nodes[t.start].prompt = 'מה זה? x = 1 = 2', /solution/],
    [t => t.nodes[t.start].prompt = 'מה מתאים לערך −2?', /negative number/],
    [t => t.nodes[t.start].options.pop(), /four/],
    [t => t.nodes[t.start].options[0].explanation = 'כי כך', /unknown key/],
    [t => t.nodes[t.start].options[0].id = 'unsure', /unsure/],
    [t => t.nodes[t.start].options[0].text = '1', /duplicate/],
    [t => t.nodes[t.start].options[0].text = '1\u200e', /invisible/],
    [t => t.nodes[t.start].options[0].signal = 'asked', /signal/],
    [t => t.nodes[t.start].options[1].signal = 'correct', /one correct/],
    [t => t.nodes[t.start].options[2].signal = 'misconception:one', /distinct misconception/],
    [t => t.nodes[t.start].unsure.next = t.start, /cycle/],
    [t => t.nodes[t.start].unsure.next = 'missing', /missing node/],
    [t => {delete t.nodes[t.start].unsure.next;}, /missing key/],
    [t => t.nodes[t.start].unsure.next = null, /exactly 5/],
    [t => t.nodes['q4-0'].unsure.next = 'q4-1', /exactly 5/],
    [t => {t.nodes.orphan = structuredClone(t.nodes['q4-0']);}, /unreachable/],
    [t => {t.entryNodes[t.start] = t.entryNodes['q2-1']; delete t.entryNodes['q2-1'];}, /exactly 3/],
    [t => t.entryNodes = {}, /short entry/],
    [t => {t.entryNodes['q2-0'].select[0].statusIn.push('guided');}, /entry selection/],
    [t => {t.entryNodes['q2-1'].select[0].statusIn.pop();}, /entry selection/],
    [t => {t.entryNodes['q2-0'].select[0].statusIn.push('unknown');}, /status/],
    [t => {t.entryNodes['q2-0'].select[0].skillRef = 'calc.rules.root';}, /tree skill/],
    [t => {
      for (const n of Object.values(t.nodes)) if (n.skillRef === 'calc.meaning.tangent') n.skillRef = 'calc.rules.power';
      for (const o of t.outcomes) for (const p of o.when) if (p.skillRef === 'calc.meaning.tangent') p.skillRef = 'calc.rules.power';
    }, /confirmed/],
    [t => {t.outcomes[0].when[0].min = -1;}, /bound/],
    [t => {t.outcomes[0].when[0].extra = true;}, /unknown key/],
    [t => {t.outcomes[0].when[0].signal = 'misconception:unseen';}, /signal/],
    [t => {t.outcomes[0].when[0].max = 0;}, /bound/],
    [t => {t.outcomes[0].lessonFocus = ['calc.bad'];}, /bare skill/],
    [t => {t.outcomes[0].label = 'English';}, /Hebrew/],
    [t => {t.outcomes[0].level = 'unknown';}, /level/],
    [t => {t.outcomes.pop();}, /8–15/],
    [t => {t.outcomes[0].when = t.outcomes[1].when;}, /matches [02] outcomes/],
    [t => {t.outcomes[0].when[0].min = 2;}, /matches 0 outcomes/],
    [t => {t.outcomes.push({...t.outcomes[0], id:'never', when:[{skillRef:'calc.rules.power', signal:'asked', min:6}]});}, /never reached/],
  ];
  for (const [mutate, error] of cases) {
    const tree = treeFixture();
    mutate(tree);
    assert.throws(() => validate(tree), error, mutate.toString());
  }
});

test('generic validator checks strict choice shape and worst-case intake coverage', () => {
  const validate = pool => validateQuizContent(pool, 'generic.v1.json');
  assert.doesNotThrow(() => validate(poolFixture()));
  for (const [mutate, error] of [
    [p => p.questions.pop(), /more than five/],
    [p => p.questions[1].intakeDependencies.push('goals'), /five.*no intake/],
    [p => p.questions[0].intakeDependencies.push('unknown'), /intake field/],
    [p => p.questions[0].intakeDependencies.push('goals'), /duplicate/],
    [p => p.questions[1].id = p.questions[0].id, /duplicate/],
    [p => p.questions[0].choices[0].signal = 'correct', /unknown key/],
    [p => p.questions[0].choices[0].id = p.questions[0].choices[1].id, /duplicate/],
    [p => p.questions[0].choices[0].text = p.unsure.text, /unsure/],
    [p => p.unsure.text = 'אחר', /unsure/],
  ]) {
    const pool = poolFixture();
    mutate(pool);
    assert.throws(() => validate(pool), error);
  }
});
