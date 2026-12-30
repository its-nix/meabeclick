// Source checks for the student page: four tabs (payments only for the payer), each page guarded, exact copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STUDENT_COPY } from '../../../../frontend/app/student/copy.ts';

const APP = fileURLToPath(new URL('../../../../frontend/app/', import.meta.url));
const read = path => readFileSync(join(APP, path), 'utf8');
function filesUnder(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(filesUnder(path));
    else if (/\.tsx?$/.test(path)) out.push(path);
  }
  return out;
}
const STUDENT_FILES = filesUnder(join(APP, 'student'));

const COPY = [
  'הדף האישי', 'המפה', 'תרגול', 'שיעורים', 'תשלומים', 'השיעור הבא: {familyWhen}', 'כתבו לנו בוואטסאפ', 'שלום, כתבתי מהדף האישי של {firstName}.',
  'החשבון', 'נכנסתם עם {email}', 'הוספת מייל נוסף', 'מעבר לדף אישי אחר', 'יציאה', 'המפה עוד לא מוכנה. כתבו לנו בוואטסאפ ונסדר את זה.',
  'שיעורים קרובים', 'אין שיעור קבוע כרגע.', 'עם {tutorName}', 'קביעת שיעור', 'שיעורים קודמים',
  'סיכומי השיעורים והדפים מהשיעורים יופיעו כאן אחרי השיעור הראשון.', 'הערה מהשיעור:', 'הדף מהשיעור (PDF)', 'הדף מהשיעור יעלה לכאן בקרוב.',
  'סיכום השיעור יופיע כאן אחרי שנדווח עליו.', 'לתשלום עכשיו: {amount}', 'אין כרגע מה לשלם.', 'תשלום ב־PayBox',
  'בביט: העבירו את הסכום למספר {phone}.', 'במזומן: שלמו למורה בסוף השיעור.',
  'אחרי התשלום, לחצו "שילמתי" ליד השיעור ובחרו איך שילמתם.', 'איך שילמתם?', 'התשלום: {date}', 'לתשלום אחרי השיעור', 'לתשלום', 'שילמתי', 'שילמתם, ואנחנו מאשרים את התשלום', 'שולם',
  'לא מצאנו את התשלום הזה. אם שילמתם, כתבו לנו בוואטסאפ.', 'תודה. נאשר את התשלום אחרי שנראה שהוא הגיע.',
  'לא הצלחנו לסמן את התשלום. רעננו את הדף ונסו שוב.', 'חיובים יופיעו כאן אחרי השיעור הראשון.',
  'עוד מייל שייכנס לאותו דף אישי, למשל של התלמיד/ה. אפשר עד שני מיילים.', 'המיילים בחשבון:', 'המייל הנוסף', 'הוספת המייל',
  'המייל נוסף. אפשר להיכנס איתו מעכשיו.', 'בחשבון כבר יש שני מיילים, וזה המקסימום.',
  'כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com', 'המייל הזה כבר בחשבון.', 'חזרה לדף האישי',
];

test('the four tabs, payments only for the payer', () => {
  const tabs = read('student/student-tabs.tsx');
  assert.ok(tabs.startsWith('"use client";'));
  for (const href of ['"/student"', '"/student/practice"', '"/student/lessons"', '"/student/payments"']) assert.ok(tabs.includes(href), href);
  assert.match(tabs, /\{showPayments && link\("\/student\/payments"/);
  assert.match(tabs, /aria-current/);
  assert.match(tabs, /usePathname\(\)/);
  assert.match(read('student/layout.tsx'), /showPayments=\{session\.isPayer\}/);
});

test('payments are gated on the payer before any data is read', () => {
  const src = read('student/payments/page.tsx');
  const gate = src.search(/if \(!session\.isPayer\) notFound\(\);/);
  assert.ok(gate >= 0, 'the payer gate');
  assert.ok(gate < src.indexOf('familyCharges('), 'the gate comes first');
});

test('every page checks the session itself', () => {
  const pages = STUDENT_FILES.filter(f => f.endsWith('page.tsx'));
  assert.equal(pages.length, 5);
  for (const f of pages) assert.match(readFileSync(f, 'utf8'), /await requireFamily\(\)/, f);
  assert.match(read('student/layout.tsx'), /await requireFamily\(\)/);
});

test('the map is the tree, the practice tab is plan 5\'s list', () => {
  const map = read('student/page.tsx');
  assert.match(map, /<TreeView data=\{view\} \/>/);
  assert.doesNotMatch(map, /editable/);
  const practice = read('student/practice/page.tsx');
  assert.match(practice, /<PracticeList/);
  assert.ok(practice.includes('practiceFor('));
  assert.match(read('practice/page.tsx'), /redirect\("\/student\/practice"\)/);
  for (const p of ['practice/game/[assignment]/page.tsx', 'practice/homework/[assignment]/page.tsx']) {
    assert.ok(read(p).includes('href="/student/practice"'), p);
    assert.ok(!read(p).includes('href="/practice"'), p);
  }
});

test('PayBox is a plain link and nothing prints a receipt', () => {
  const src = read('student/payments/page.tsx');
  assert.ok(src.includes('PAYBOX_LINK'));
  assert.match(src, /target="_blank" rel="noopener noreferrer"/);
  assert.match(src, /action="\/student\/payments\/claim"/);
  for (const f of STUDENT_FILES) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!text.includes('קבלה') && !/receipt/i.test(text), f);
  }
});

test('the emails page posts a typed email field', () => {
  const src = read('student/emails/page.tsx');
  assert.match(src, /action="\/student\/emails\/add"/);
  assert.match(src, /type="email"/);
  assert.match(src, /autoComplete="email"/);
  assert.match(src, /redirect\("\/student"\)/);
});

test('every string is in the copy table', () => {
  const values = Object.values(STUDENT_COPY);
  for (const text of COPY) assert.ok(values.includes(text), text);
  for (const f of STUDENT_FILES.filter(f => f.endsWith('.tsx'))) {
    const runs = readFileSync(f, 'utf8').match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    assert.deepEqual(runs, [], `${f} has Hebrew outside the copy table`);
  }
});

test('the copy has no banned words', () => {
  let slashes = 0;
  for (const f of STUDENT_FILES) {
    const runs = readFileSync(f, 'utf8').match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '!', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
      slashes += (run.match(/\/[הת]/g) ?? []).length;
    }
  }
  assert.equal(slashes, 1, 'one slash form, in the emails intro');
});
