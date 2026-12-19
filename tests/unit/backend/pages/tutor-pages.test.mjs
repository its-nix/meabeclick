// Source checks for the tutor's pages: the four-section dashboard, a tutor's student page, and their copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUTOR_PAGES_COPY } from '../../../../frontend/app/tutor/pages-copy.ts';

const TUTOR = fileURLToPath(new URL('../../../../frontend/app/tutor/', import.meta.url));
const read = path => readFileSync(join(TUTOR, path), 'utf8');
function filesUnder(dir) {
  let out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out = out.concat(filesUnder(path));
    else if (path.endsWith('.tsx')) out.push(path);
  }
  return out;
}
const NEW_FILES = ['pages-copy.ts', 'tutor.ts', 'layout.tsx', 'tutor-nav.tsx', 'page.tsx', 'prep-card.tsx', 'students/[student]/page.tsx'];

const COPY = [
  'ניווט', 'לוח הבקרה', 'תשלומים', 'הגדרות יומן', 'שולם לפי המשפחה', 'שיעורים שלא נכנסו ליומן', 'הוסיפו את השיעור ליומן ידנית, או נסו שוב.',
  'לנסות שוב', 'השיעור נכנס ליומן.', 'עדיין לא הצלחנו לכתוב ליומן. הוסיפו את השיעור ידנית.', 'תלמידים', 'חיפוש תלמיד/ה', 'שם או מייל', 'חיפוש',
  'עוד אין תלמידים. תלמידים חדשים מגיעים מקביעת שיעור באתר.', 'לא מצאנו תלמידים בשם הזה. נסו חלק מהשם או מייל.', 'השיעור הבא: {tutorWhen}',
  'אין שיעור קבוע', 'המפה', 'מיילים:', 'מייל התשלומים', 'שולם לפי המשפחה: {n} מחכים לאישור', 'לתשלומים', 'מייל נוסף', 'הוספת המייל',
  'היסטוריה', 'תאריך', 'נושא או יכולת', 'צבע', 'מקור', 'עוד אין סימונים. סימונים מדיווחים, משחקים ושיעורי בית יופיעו כאן.',
  'מוצגים 100 הסימונים האחרונים.',
];

test('the dashboard has exactly four sections', () => {
  assert.equal(read('page.tsx').match(/<section/g).length, 4);
});

test('the dashboard uses the shared rules', () => {
  const src = read('page.tsx');
  for (const call of ['tutorStudents(', 'calendarAlerts(', 'claimsWaiting(', 'tutorWhen(', 'requireTutor()']) assert.ok(src.includes(call), call);
  assert.match(src, /\{alerts\.length > 0 && \(/);
  assert.match(src, /action="\/tutor\/calendar\/retry"/);
  assert.match(src, /name="booking"/);
  assert.match(src, /type="search"/);
  assert.match(src, /name="q"/);
  assert.ok(src.indexOf('alerts.length > 0') < src.indexOf('<section'), 'the alert comes first');
  assert.match(read('prep-card.tsx'), /claimed && /);
});

test('the nav links the tutor\'s three places and signs out', () => {
  const nav = read('tutor-nav.tsx');
  assert.ok(nav.startsWith('"use client";'));
  for (const href of ['"/tutor"', '"/tutor/payments"', '"/tutor/calendar"']) assert.ok(nav.includes(href), href);
  assert.match(nav, /aria-current/);
  assert.match(nav, /usePathname\(\)/);
  assert.match(nav, /action="\/signout"/);
  assert.match(read('layout.tsx'), /<TutorNav/);
});

test('the tutor\'s student page checks access before reading', () => {
  const src = read('students/[student]/page.tsx');
  const gate = src.indexOf('canSeeStudent(');
  assert.ok(gate > 0);
  assert.ok(gate < src.indexOf('studentTreeView('), 'before the tree');
  assert.ok(gate < src.indexOf('treeHistory('), 'before the history');
  assert.match(src, /editable=\{\{ overrideUrl: `\/tutor\/students\/\$\{student\.id\}\/tree` \}\}/);
  assert.match(src, /notFound\(\)/);
  assert.match(src, /redirect\("\/tutor"\)/);
  assert.match(src, /action=\{`\/tutor\/students\/\$\{student\.id\}\/emails`\}/);
  assert.match(src, /claimCountFor\(/);
});

test('no ISO dates on tutor pages', () => {
  for (const f of filesUnder(TUTOR)) assert.doesNotMatch(readFileSync(f, 'utf8'), /\blessonWhen\b/, f);
  const when = readFileSync(new URL('./when.test.mjs', import.meta.url), 'utf8');
  assert.ok(!when.includes('ALLOWED'), 'the allow-list is gone');
});

test('every string is in the copy table', () => {
  const values = Object.values(TUTOR_PAGES_COPY);
  for (const text of COPY) assert.ok(values.includes(text), text);
});

test('the copy has no banned words', () => {
  let slashes = 0;
  for (const f of NEW_FILES) {
    const runs = read(f).match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '!', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
      slashes += (run.match(/\/[הת]/g) ?? []).length;
    }
  }
  assert.equal(slashes, 1, 'one slash form, in the search label');
});
