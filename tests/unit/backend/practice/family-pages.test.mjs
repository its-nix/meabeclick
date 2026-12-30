// Source checks for the family's practice pages: copy for every refusal, no answers in the browser, plain Hebrew, rendered math.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRACTICE_COPY } from '../../../../frontend/app/practice/copy.ts';

const FRONT = new URL('../../../../frontend/', import.meta.url);
const read = path => readFileSync(new URL(path, FRONT), 'utf8');
const PAGES = [
  'components/math-text.tsx', 'app/practice/practice-list.tsx', 'app/student/practice/page.tsx', 'app/practice/game/[assignment]/page.tsx',
  'app/practice/game/[assignment]/game-player.tsx', 'app/practice/homework/[assignment]/page.tsx', 'app/practice/homework/[assignment]/homework-answers.tsx',
  'app/practice/cards/[assignment]/page.tsx', 'app/practice/cards/[assignment]/cards-player.tsx',
];

/** The `const <name> ... = { code: "copyKey", ... }` map in a source file. */
function codeMap(src, name) {
  const m = src.match(new RegExp(`const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`));
  assert.ok(m, `a ${name} map`);
  return Object.fromEntries([...m[1].matchAll(/["']?([\w-]+)["']?:\s*["'](\w+)["']/g)].map(x => [x[1], x[2]]));
}

test('every refusal a family can meet has copy', () => {
  const answers = codeMap(read('app/practice/homework/[assignment]/homework-answers.tsx'), 'ERRORS');
  for (const code of ['not-found', 'forbidden', 'closed', 'question', 'type', 'size', 'empty', 'count', 'rate', 'heic', 'drive', 'unreadable', 'invalid']) {
    assert.ok(answers[code], `homework: ${code}`);
    assert.equal(typeof PRACTICE_COPY[answers[code]], 'string', `homework: ${code} → ${answers[code]}`);
  }
  assert.equal(answers.type, 'errorType');
  assert.equal(answers.closed, 'errorClosed');
  const game = codeMap(read('app/practice/game/[assignment]/game-player.tsx'), 'ERRORS');
  for (const code of ['not-found', 'forbidden', 'rate', 'stale', 'invalid', 'attempt-first', 'unavailable']) {
    assert.ok(game[code], `game: ${code}`);
    assert.equal(typeof PRACTICE_COPY[game[code]], 'string', `game: ${code} → ${game[code]}`);
  }
  assert.equal(game.stale, 'gameStale');
  assert.equal(game.unavailable, 'gameUnavailable');
});

test('the copy table is exact', () => {
  assert.equal(PRACTICE_COPY.listHeading, 'תרגול');
  assert.equal(PRACTICE_COPY.gamePassed, 'עברתם · {correct} מתוך {total}');
  assert.equal(PRACTICE_COPY.notPassedLine, 'כדי לעבור צריך {needed} נכונות בניסיון הראשון. אפשר לשחק שוב מההתחלה.');
  assert.equal(PRACTICE_COPY.submitConfirm, 'לשלוח את שיעורי הבית לבדיקה? אחרי השליחה אי אפשר להחליף קבצים.');
  assert.equal(PRACTICE_COPY.errorSize, 'הקובץ לא נשמר כי הוא גדול מ־15 MB. צלמו שוב או בחרו קובץ קטן יותר.');
  assert.equal(Object.keys(PRACTICE_COPY).length, 78);
});

test('answers never reach the browser', () => {
  const page = read('app/practice/game/[assignment]/page.tsx');
  assert.match(page, /rounds=\{publicRounds\(/);
  assert.doesNotMatch(page, /=\{[^}]*content\.rounds\s*\}/);
  const player = read('app/practice/game/[assignment]/game-player.tsx');
  for (const key of ['solution:', 'answer:', 'hints:']) assert.ok(!player.includes(key), key);
  assert.doesNotMatch(player, /reasoning/);
  assert.match(player, /\/practice\/game\/\$\{[^}]+\}\/play/);
  assert.match(player, /\/practice\/game\/\$\{[^}]+\}\/action/);
});

test('the homework page takes photos or PDFs, one fetch per file', () => {
  const src = read('app/practice/homework/[assignment]/homework-answers.tsx');
  // No HEIC in accept: iPhone Safari then converts the photo to JPEG on the phone, sparing the server.
  assert.match(src, /accept="image\/jpeg,image\/png,application\/pdf"/);
  // Submit waits while any file is still uploading.
  assert.match(src, /const anyUploading = Object\.values\(uploading\)\.some\(n => n > 0\)/);
  assert.equal((src.match(/disabled=\{[^}]*anyUploading/g) ?? []).length, 2);
  assert.doesNotMatch(src, /capture/);
  assert.match(src, /new FormData\(\)/);
  assert.match(src, /\/practice\/homework\/\$\{[^}]+\}\/files/);
  assert.match(src, /src=\{`\/files\/\$\{[^}]+\}`\}/);
  for (const p of PAGES.filter(p => p.endsWith('page.tsx'))) assert.match(read(p), /import "katex\/dist\/katex\.min\.css"/, p);
});

test('the copy has no banned words', () => {
  const bangs = [];
  for (const f of ['app/practice/copy.ts', ...PAGES]) {
    const runs = read(f).match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
      if (run.includes('!')) bangs.push(run);
    }
  }
  assert.deepEqual(bangs, ['עברתם את המשחק!']);
});

test('math is rendered, not printed', () => {
  for (const f of ['app/practice/practice-list.tsx', 'app/practice/game/[assignment]/game-player.tsx', 'app/practice/homework/[assignment]/homework-answers.tsx', 'app/practice/cards/[assignment]/cards-player.tsx']) {
    assert.match(read(f), /import \{[^}]*\b(MathText|mathText)\b[^}]*\} from/, f);
  }
});
