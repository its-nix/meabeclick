// Source checks for the tutor's practice pages: review list items, the homework editor and the marking form.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TUTOR_PRACTICE_COPY } from '../../../../frontend/app/tutor/practice-copy.ts';

const TUTOR = new URL('../../../../frontend/app/tutor/', import.meta.url);
const read = path => readFileSync(new URL(path, TUTOR), 'utf8');
const PAGES = ['review-list.tsx', 'homework/[item]/page.tsx', 'homework/[item]/homework-editor.tsx', 'marking/[assignment]/page.tsx', 'marking/[assignment]/marking-form.tsx'];

function codeMap(src, name) {
  const m = src.match(new RegExp(`const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  assert.ok(m, `a ${name} map`);
  return Object.fromEntries([...m[1].matchAll(/["']?([\w-]+)["']?:\s*["'](\w+)["']/g)].map(x => [x[1], x[2]]));
}

test('every editor and marking error has copy', () => {
  const editor = codeMap(read('homework/[item]/homework-editor.tsx'), 'ERRORS');
  for (const code of ['empty', 'long', 'math', 'personal', 'none', 'unknown-question', 'not-found', 'forbidden', 'stale', 'approved', 'dismissed', 'drive', 'unreadable', 'invalid']) {
    assert.equal(typeof TUTOR_PRACTICE_COPY[editor[code]], 'string', `editor: ${code} → ${editor[code]}`);
  }
  assert.equal(editor.stale, 'errorStale');
  assert.equal(editor.personal, 'errorPersonal');
  const marking = codeMap(read('marking/[assignment]/marking-form.tsx'), 'ERRORS');
  for (const code of ['unanswered', 'unknown-question', 'comment', 'not-found', 'forbidden', 'not-submitted', 'drive', 'unreadable', 'invalid']) {
    assert.equal(typeof TUTOR_PRACTICE_COPY[marking[code]], 'string', `marking: ${code} → ${marking[code]}`);
  }
  assert.equal(marking.comment, 'errorComment');
  assert.equal(TUTOR_PRACTICE_COPY.errorMath, 'בשאלה {n} יש נוסחה שלא מוצגת נכון. כתבו נוסחאות בין \\( ל־\\), למשל \\(x^2\\).');
  assert.equal(TUTOR_PRACTICE_COPY.marksRemaining, 'נשמר. נשארו {k} תשובות לבדוק.');
  assert.equal(Object.keys(TUTOR_PRACTICE_COPY).length, 48);
});

test('the review list renders every item kind', () => {
  const src = read('review-list.tsx');
  for (const kind of ['homework-approval', 'answers-to-mark', 'practice-dropped']) assert.ok(src.includes(`"${kind}"`), kind);
  assert.match(src, /\/tutor\/homework\/\$\{item\.itemId\}/);
  assert.match(src, /\/tutor\/marking\/\$\{item\.assignmentId\}/);
  assert.match(src, /action="\/tutor\/notices\/dismiss"/);
  assert.match(src, /name="notice"/);
});

test('the editor and the marking form post what the routes take', () => {
  const editor = read('homework/[item]/homework-editor.tsx');
  assert.match(editor, /maxLength=\{1500\}/);
  assert.match(editor, /\/tutor\/homework\/\$\{[^}]+\}\/save/);
  assert.match(editor, /action=\{`\/tutor\/homework\/\$\{[^}]+\}\/dismiss`\}/);
  assert.match(editor, /router\.refresh\(\)/);
  assert.match(editor, /MathText/);
  const form = read('marking/[assignment]/marking-form.tsx');
  assert.match(form, /maxLength=\{500\}/);
  assert.match(form, /aria-pressed/);
  assert.match(form, /\/tutor\/marking\/\$\{[^}]+\}\/save/);
  assert.match(form, /src=\{`\/files\/\$\{[^}]+\}`\}/);
  for (const p of ['homework/[item]/page.tsx', 'marking/[assignment]/page.tsx']) assert.match(read(p), /import "katex\/dist\/katex\.min\.css"/, p);
});

test('the copy has no banned words', () => {
  for (const f of ['practice-copy.ts', ...PAGES]) {
    const runs = read(f).match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '!', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
    }
  }
});
