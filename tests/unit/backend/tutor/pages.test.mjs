// Source checks for the tutor dashboard, the prep card and the report page: copy, order and the WhatsApp link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = new URL('../../../../frontend/app/tutor/', import.meta.url);
const read = path => readFileSync(new URL(path, APP), 'utf8');
const FILES = ['page.tsx', 'prep-card.tsx', 'review-list.tsx', 'report/[booking]/page.tsx', 'report/[booking]/report-form.tsx'];

const REPORT_ERRORS = {
  'pdf-missing': 'חסר הקובץ מ־Notability.',
  'pdf-type': 'הקובץ הזה לא PDF. ייצאו מ־Notability כ־PDF ונסו שוב.',
  'pdf-size': 'הקובץ גדול מ־40 MB. ייצאו אותו שוב באיכות נמוכה יותר.',
  note: 'ההערה ארוכה מ־1000 תווים. קצרו אותה.',
  marks: 'אחד הנושאים לא שייך לכיתה של התלמיד/ה. רעננו את הדף ונסו שוב.',
  already: 'הדיווח על השיעור הזה כבר נשמר. רעננו את הדף.',
  'not-started': 'אפשר לדווח רק אחרי שהשיעור התחיל.',
  cancelled: 'השיעור הזה בוטל, אז אין מה לדווח.',
  other: 'לא הצלחנו לשמור את הדיווח. הקובץ והסימונים עדיין כאן, נסו שוב.',
};
const CODES = ['pdf-missing', 'pdf-type', 'pdf-size', 'note', 'marks', 'not-found', 'forbidden', 'cancelled', 'not-started', 'already'];

test('every report error has copy', () => {
  const src = read('report/[booking]/report-form.tsx');
  for (const text of Object.values(REPORT_ERRORS)) assert.ok(src.includes(text), text);
  const map = src.match(/const MESSAGES[^=]*=\s*\{([\s\S]*?)\n\};/);
  assert.ok(map, 'a MESSAGES map');
  for (const code of CODES) assert.match(map[1], new RegExp(`(^|[\\s,{])["']?${code}["']?:`), code);
});

test('the dashboard has its four sections in order', () => {
  const src = read('page.tsx');
  // תלמידים comes from TUTOR_PAGES_COPY.studentsHeading.
  const at = [...['שיעורים קרובים', 'דיווחים שמחכים', 'לבדיקה'].map(h => src.indexOf(`>${h}<`)), src.indexOf('>{P.studentsHeading}<')];
  assert.ok(at.every(i => i > 0), String(at));
  assert.ok(at[0] < at[1] && at[1] < at[2] && at[2] < at[3], String(at));
  assert.match(src, /upcomingLessons\(/);
  assert.match(src, /reportsWaiting\(/);
  assert.match(src, /reviewList\(/);
});

test('the owner\'s Drive link moved to the calendar page', () => {
  assert.ok(read('calendar/page.tsx').includes('חיבור ל־Drive'));
  assert.ok(!read('page.tsx').includes('חיבור ל־Drive'));
});

test('the prep card says how the lesson stands and has nothing to copy into ChatGPT', () => {
  const src = read('prep-card.tsx'), copy = read('pages-copy.ts');
  assert.doesNotMatch(src + copy, /ChatGPT|פרומפט|clipboard/);
  for (const text of ['השיעור מוכן ב־T3 Code.', 'מכינים את השיעור ב־T3 Code.', 'הכנת השיעור לוקחת יותר מהרגיל.', 'לא הצלחנו להכין את השיעור.']) assert.ok(copy.includes(text), text);
  assert.match(src, /state === "failed" && \(\s*<form method="post" action=\{`\/tutor\/bookings\/\$\{card\.bookingId\}\/prepare`\}>/);
  for (const text of ['קבצים מהמשפחה', 'המשפחה לא צירפה קבצים.', 'הורדת כל הקבצים']) assert.ok(src.includes(text), text);
  assert.match(src, /\/tutor\/bookings\/\$\{[^}]+\}\/files/);
  assert.match(src, /\/files\/\$\{[^}]+\}/);
});

test('the review list retries by a plain form', () => {
  const src = read('review-list.tsx');
  assert.match(src, /action="\/tutor\/jobs\/retry"/);
  assert.match(src, /name="job"/);
  assert.ok(src.includes('לנסות שוב'));
  assert.match(src, /<bdi>/);
});

test('the WhatsApp button is a plain link', () => {
  const src = read('report/[booking]/page.tsx');
  assert.match(src, /sendToFamilyUrl\(/);
  assert.match(src, /rel="noopener"/);
  assert.match(src, /target="_blank"/);
  assert.doesNotMatch(src, /fetch\(/);
  for (const text of ['הדיווח נשמר והמפה עודכנה.', 'הדף מהשיעור בדרך ל־Drive.', 'הדף מהשיעור שמור ב־Drive.',
    'הדף מהשיעור לא נשמר ב־Drive. אפשר לנסות שוב מהרשימה "לבדיקה" בלוח הבקרה.', 'שליחת הסיכום בוואטסאפ']) {
    assert.ok(src.includes(text), text);
  }
});

test('the report form has its fields and toggles', () => {
  const src = read('report/[booking]/report-form.tsx');
  assert.match(src, /accept="application\/pdf"/);
  assert.match(src, /maxLength=\{1000\}/);
  assert.match(src, /aria-pressed/);
  assert.match(src, /router\.refresh\(\)/);
  for (const text of ['הדף מ־Notability (PDF)', 'עד 40 MB', 'מה עשינו בשיעור', 'סמנו רק את הנושאים שעבדתם עליהם.', 'נלמד', 'קשה', 'הובן',
    'ניקוי', 'יכולות', 'הערה קצרה (לא חובה)',
    'המשפחה תראה אותה בדף האישי, והיא תעזור בהכנת השיעור הבא.', 'שמירת הדיווח', 'שומרים את הדיווח…']) {
    assert.ok(src.includes(text), text);
  }
  // The color names (אפור, לבן, צהוב, אדום, ירוק) come from the tree's shared module.
  assert.match(src, /import \{[^}]*COLOR_NAME[^}]*\} from "@\/lib\/tree\/color-classes"/);
  assert.match(src, /COLOR_NAME\[color\]/);
});

test('the copy has no banned words', () => {
  for (const f of FILES) {
    const runs = read(f).match(/[\u05D0-\u05EA][^"'<>{}\n]*/g) ?? [];
    assert.ok(runs.length > 0, f);
    for (const run of runs) {
      for (const banned of ['ניתן', 'אנא', 'בעת', 'אירעה', '!', '—']) assert.ok(!run.includes(banned), `${f}: ${banned} in "${run}"`);
    }
  }
});
