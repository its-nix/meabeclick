// The question box reads only the asking student's student-visible memory.
//
// The leak test plants marker strings in every place a student must never
// read from: tutor-private facts, hypotheses (proposed and tutor-confirmed),
// free text stored under an allowlisted field, a row mislabelled
// student-visible, and another student's memory. It then captures what the
// agent actually receives, both the prompt and the run folder's AGENTS.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ~/.codex/AGENTS.md on a developer machine must not stop the stub engine.
process.env.CODEX_HOME = mkdtempSync(join(tmpdir(), 'codex-home-'));
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'ask-memory-')), 'db.sqlite');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { askAgent, buildAskPrompt, studentMemoryForAsk, ASK_MEMORY_CHARS } = await import('../../src/lib/server/ask.ts');
const M = await import('../../src/lib/server/student-memory/store.ts');
const { handle } = await import('../../src/lib/server/db.ts');
const E = await import('../../src/lib/server/entities.ts');
const { seedMemory } = await import('./student-memory-seed.mjs');

let serial = 0;
function student() {
  const n = ++serial;
  const account = E.createAccount({ name: 'Synthetic ask family ' + n, credential: 'ask-memory-acc-' + n });
  return E.createStudent({ code: 'ask-memory-' + n, name: 'Synthetic ' + n, accountId: account.id, credential: 'ask-memory-st-' + n }).id;
}
const add = (studentId, over) => seedMemory(handle, M, { studentId, tier: 'confirmed', section: 'tutor-private', sourceKind: 'tutor', sourceRef: 'seed', ...over });
const grade = (studentId, level) => add(studentId, { tier: 'family', section: 'student-visible', sourceKind: 'intake', sourceRef: 'intake:grade', text: `כיתה: ${level}` });
const CTX = { name: 'יובל', level: 'כיתה ט', subject: 'מתמטיקה', tutor: 'מאיה', recentLessons: '' };
const MARKERS = ['TUTOR_PRIVATE_MARKER', 'PROPOSED_HYPOTHESIS_MARKER', 'CONFIRMED_HYPOTHESIS_MARKER', 'FREE_TEXT_GRADE_MARKER', 'MISLABELLED_MARKER', 'OTHER_STUDENT_MARKER'];

async function stubEngine(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ask-memory-stub-'));
  const previous = process.env.CODEX_BIN;
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_BIN; else process.env.CODEX_BIN = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const bin = join(dir, 'codex'), capture = join(dir, 'capture.json');
  await writeFile(bin, `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ guidance: readFileSync('AGENTS.md', 'utf8'), prompt }));
writeFileSync(args[args.indexOf('-o') + 1], 'תשובה');
`, { mode: 0o755 });
  process.env.CODEX_BIN = bin;
  return async () => JSON.parse(await readFile(capture, 'utf8'));
}

test("student A's question reaches the agent with A's student-visible memory only", async t => {
  const a = student(), b = student();
  grade(a, 'כיתה ט');
  add(a, { tier: 'family', section: 'student-visible', sourceKind: 'intake', sourceRef: 'intake:bagrut-units', text: 'בגרות במתמטיקה: 4 יחידות' });
  add(a, { text: 'TUTOR_PRIVATE_MARKER avoids asking for help' });
  M.proposeStudentMemory({ studentId: a, sourceKind: 'chat', sourceRef: 'c1', text: 'PROPOSED_HYPOTHESIS_MARKER anxious about tests' });
  const confirmed = M.proposeStudentMemory({ studentId: a, sourceKind: 'review', sourceRef: 'r1', text: 'CONFIRMED_HYPOTHESIS_MARKER prefers diagrams' });
  M.confirmMemoryItem(confirmed.id, 'tutor');
  add(a, { tier: 'family', section: 'student-visible', sourceKind: 'intake', sourceRef: 'intake:grade', text: 'כיתה: FREE_TEXT_GRADE_MARKER' });
  add(a, { section: 'student-visible', sourceKind: 'report', sourceRef: 'report:1:note', text: 'MISLABELLED_MARKER struggled' });
  grade(b, 'כיתה יא');
  add(b, { tier: 'family', section: 'student-visible', sourceKind: 'intake', sourceRef: 'intake:goals', text: 'OTHER_STUDENT_MARKER' });

  const memory = studentMemoryForAsk(a);
  assert.match(memory.text, /כיתה: כיתה ט/);
  assert.match(memory.text, /4 יחידות/);
  assert.equal(memory.hash, createHash('sha256').update(memory.text).digest('hex'));

  const captured = await stubEngine(t);
  assert.equal(await askAgent({ ...CTX, studentMemory: memory.text }, 'איך פותרים משוואה?', []), 'תשובה');
  const { guidance, prompt } = await captured();
  const seen = guidance + '\n' + prompt;
  assert.match(prompt, /כיתה: כיתה ט/);
  assert.doesNotMatch(seen, /כיתה יא/, "another student's grade");
  for (const marker of MARKERS) assert.ok(!seen.includes(marker), marker);
  assert.doesNotMatch(guidance, /כיתה ט/, 'memory is fenced data in the prompt, never run-folder instructions');
});

test('no student-visible memory leaves the memory section out entirely', async t => {
  const a = student();
  add(a, { text: 'TUTOR_PRIVATE_MARKER only' });
  const memory = studentMemoryForAsk(a);
  assert.deepEqual(memory, { text: undefined, hash: null });
  const captured = await stubEngine(t);
  await askAgent({ ...CTX, studentMemory: memory.text }, 'שאלה', []);
  const { guidance, prompt } = await captured();
  assert.doesNotMatch(prompt, /הקשר לימודי מאושר|אין עדיין פריטים|מה ידוע עליי/);
  assert.ok(!(guidance + prompt).includes('TUTOR_PRIVATE_MARKER'));
});

test('the Ask memory is bounded by whole lines and hashed as sent', () => {
  const long = ['# מה ידוע עליי בלמידה', '## מה סיפרתם לנו', ...Array.from({ length: 400 }, (_, i) => `- שורה ${i} ` + 'א'.repeat(20))].join('\n');
  const memory = studentMemoryForAsk(1, () => ({ text: long, hash: 'unused', itemIds: [1] }));
  assert.ok(memory.text.length <= ASK_MEMORY_CHARS, String(memory.text.length));
  assert.ok(long.startsWith(memory.text), 'cut on a line boundary, never mid-line');
  assert.match(memory.text, /^# מה ידוע עליי בלמידה\n## מה סיפרתם לנו\n- שורה 0 /);
  assert.equal(memory.hash, createHash('sha256').update(memory.text).digest('hex'));
  const prompt = buildAskPrompt({ ...CTX, studentMemory: 'א'.repeat(ASK_MEMORY_CHARS) + 'OUTSIDE_ASK_BOUND' }, 'שאלה', []);
  assert.doesNotMatch(prompt, /OUTSIDE_ASK_BOUND/);
});

test('a memory failure degrades to no memory and never blocks the answer', () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    assert.deepEqual(studentMemoryForAsk(7, () => { throw Error('PRIVATE db detail'); }), { text: undefined, hash: null });
  } finally { console.error = original; }
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /PRIVATE|\b7\b/);
});

test('the route reads memory for the session-resolved learner and logs only its hash', () => {
  const route = readFileSync(join(ROOT, 'src/routes/api/ask/+server.ts'), 'utf8');
  assert.match(route, /studentInScope\(access, slug\)/);
  assert.match(route, /studentMemoryForAsk\(learner\.id\)/, 'the student id comes from the session, never the request body');
  assert.doesNotMatch(route, /compileStudentMemory/, 'the route must not bypass the Ask reader');
  assert.match(route, /studentMemory: memory\.text/);
  assert.match(route, /ask failed \[\$\{kind\}\] memory=\$\{memoryTag\}/);
});
