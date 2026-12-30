// Source checks for the tutor's pages: the four-section dashboard, a tutor's student page, and their copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CALENDAR_ERRORS, CANCEL_ERRORS, TUTOR_PAGES_COPY } from '../../../../frontend/app/tutor/pages-copy.ts';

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
const NEW_FILES = ['pages-copy.ts', 'tutor.ts', 'layout.tsx', 'tutor-nav.tsx', 'page.tsx', 'prep-card.tsx', 'students/[student]/page.tsx', 'payments/page.tsx', 'payments/income.tsx', 'calendar/page.tsx', 'cancel-lesson.tsx'];

const COPY = [
  'ניווט', 'לוח הבקרה', 'תשלומים', 'הגדרות יומן', 'שולם לפי המשפחה', 'שיעורים שלא נכנסו ליומן', 'הוסיפו את השיעור ליומן ידנית, או נסו שוב.',
  'לנסות שוב', 'השיעור נכנס ליומן.', 'עדיין לא הצלחנו לכתוב ליומן. הוסיפו את השיעור ידנית.', 'תלמידים', 'חיפוש תלמיד/ה', 'שם או מייל', 'חיפוש',
  'עוד אין תלמידים. תלמידים חדשים מגיעים מקביעת שיעור באתר.', 'לא מצאנו תלמידים בשם הזה. נסו חלק מהשם או מייל.', 'השיעור הבא: {tutorWhen}',
  'אין שיעור קבוע', 'המפה', 'מיילים:', 'מייל התשלומים', 'שולם לפי המשפחה: {n} מחכים לאישור', 'לתשלומים', 'מייל נוסף', 'הוספת המייל',
  'היסטוריה', 'תאריך', 'נושא או יכולת', 'צבע', 'מקור', 'עוד אין סימונים. סימונים מדיווחים, משחקים ושיעורי בית יופיעו כאן.',
  'מוצגים 100 הסימונים האחרונים.',
  // Task 12
  'תשלומים', 'מחכים לאישור', 'אין תשלומים שמחכים לאישור.', 'אישור התשלום', 'לא התקבל', 'לא שולמו', 'כל השיעורים שולמו.', 'התקבל תשלום',
  'יתרות', 'תלמיד/ה', 'לתשלום', 'מחכה לאישור', 'אין יתרות פתוחות.', 'התשלום נרשם.', 'סימנו שהתשלום לא התקבל. המשפחה תראה את זה בדף האישי.',
  'התשלום הזה כבר טופל. רעננו את הדף.', 'הגדרות יומן', 'אפשר לקבוע שיעורים.', 'עוד אי אפשר לקבוע שיעורים: {missing}',
  'אין יומן שיעורים', 'אין כתובת יומן פרטית', 'משפחות קובעות רק בתוך אירועים ביומן שהכותרת שלהם כוללת "זמין להוראה", בשבוע הקרוב.',
  'יומן השיעורים (מזהה היומן ב־Google)', '{n} כתובות יומן פרטיות שמורות', 'כתובות חדשות במקום השמורות (iCal)',
  'כתובת אחת בכל שורה. שדה ריק משאיר את השמורות. אחרי השמירה הן לא מוצגות שוב.', 'מחיקת כל הכתובות השמורות', 'חדר ה־Meet הקבוע',
  'אפשר להשאיר ריק אם אין.', 'שמירה', 'ההגדרות נשמרו.', 'Drive',
  'איך שילמו?', 'תשלומים שהתקבלו', 'תקופה', 'כל הזמן', 'הצגה', 'סך הכול, {period}: {amount}', 'אין תשלומים בתקופה הזאת.', 'הכול שולם', 'עוד אין תשלומים',
  // Task 13
  'ביטול השיעור', 'לבטל את השיעור? החיוב שלו יבוטל.', 'כן, לבטל', 'לא', 'השיעור בוטל.',
  'השיעור בוטל. התשלום עליו כבר התקבל, ואת ההחזר עושים ידנית.', 'שיעורים קרובים', 'אין שיעורים קרובים.',
];
const CALENDAR_ERROR_COPY = {
  calendarId: 'מזהה היומן ארוך מדי. העתיקו אותו מהגדרות היומן ב־Google.',
  busyIcs: 'כתובת יומן צריכה להתחיל ב־https://. אפשר עד 10 כתובות.',
  meetUrl: 'הקישור לחדר ה־Meet לא תקין. העתיקו אותו מ־Google Meet, למשל https://meet.google.com/abc-defg-hij',
};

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
  assert.equal(slashes, 2, 'two slash forms: the search label and the balances column');
});

test('settle forms post the charge and an outcome', () => {
  const src = read('payments/page.tsx');
  assert.match(src, /action="\/tutor\/payments\/settle"/);
  assert.match(src, /name="charge"/);
  assert.equal(src.match(/value="paid"/g).length, 2);
  assert.equal(src.match(/value="not-received"/g).length, 1);
  const unpaid = src.indexOf('{P.unpaidHeading}');
  assert.ok(src.indexOf('{P.claimedHeading}') < src.indexOf('value="not-received"'));
  assert.ok(src.indexOf('value="not-received"') < unpaid, 'not received only for a claim');
  assert.match(src, /tutorPayments\(/);
  assert.match(src, /role="status"/);
  assert.equal(src.match(/<section/g).length, 3);
  assert.match(src, /<Income income=\{income\} month=\{month\} \/>/);
});

test('the calendar page never prints a busy address', () => {
  const src = read('calendar/page.tsx');
  assert.ok(src.includes('busyCount'));
  assert.doesNotMatch(src, /\.busyIcs\b/);
  const area = src.match(/<textarea[^>]*>/);
  assert.ok(area, 'a textarea');
  assert.doesNotMatch(area[0], /defaultValue|value=/);
  assert.match(area[0], /name="busyIcs"/);
  assert.match(src, /action="\/tutor\/calendar\/save"/);
  assert.doesNotMatch(src, /type="time"/, 'no weekly hours');
  assert.match(src, /name="clearBusy"/);
  assert.doesNotMatch(src, /name="tutor"/, 'no other tutor\'s settings');
  assert.doesNotMatch(src, /"use client"/);
});

test('every calendar field has an error line', () => {
  assert.deepEqual(CALENDAR_ERRORS, CALENDAR_ERROR_COPY);
  const src = read('../../lib/server/booking/calendar-admin.ts');
  const fields = src.match(/export type CalendarField = ([^;]+);/)[1].match(/'(\w+)'/g).map(f => f.slice(1, -1));
  assert.deepEqual(Object.keys(CALENDAR_ERRORS).sort(), fields.sort());
});

test('the Drive link is the owner\'s, on the calendar page', () => {
  const src = read('calendar/page.tsx');
  const guard = src.indexOf('role === "owner" && (');
  assert.ok(guard > 0);
  assert.ok(src.indexOf('חיבור ל־Drive') > guard);
  assert.ok(src.indexOf('href="/tutor/drive"') > guard);
});

test('a lesson row cancels with an inline confirm', () => {
  const src = read('cancel-lesson.tsx');
  assert.match(src, /^"use client";/);
  assert.match(src, /method="post" action=\{`\/tutor\/bookings\/\$\{bookingId\}\/cancel`\}/);
  assert.match(src, /name="back" value=\{back\}/);
  for (const key of ['cancelButton', 'cancelConfirm', 'cancelYes', 'cancelNo']) assert.ok(src.includes(`P.${key}`), key);
  assert.ok(src.indexOf('P.cancelConfirm') < src.indexOf('P.cancelYes'), 'the confirm asks before the button');
  assert.doesNotMatch(src, /fetch\(/, 'a plain form post');
  assert.match(read('prep-card.tsx'), /<CancelLesson bookingId=\{card\.bookingId\} back="\/tutor" \/>/);
  const home = read('page.tsx');
  assert.match(home, /isToday\(row\.start\) && <CancelLesson bookingId=\{row\.bookingId\} back="\/tutor" \/>/);
  assert.match(home, /<CancelResult q=\{q\} \/>/);
  const page = read('students/[student]/page.tsx');
  assert.ok(page.indexOf('canSeeStudent(') < page.indexOf('cancellableLessons('), 'access before the lessons');
  assert.match(page, /<CancelLesson bookingId=\{l\.bookingId\} back=\{`\/tutor\/students\/\$\{student\.id\}`\} \/>/);
  assert.match(page, /<CancelResult q=\{q\} \/>/);
  assert.equal(page.match(/<section/g).length, 2, 'upcoming lessons and history');
});

test('every cancel refusal has a line', () => {
  assert.deepEqual(Object.keys(CANCEL_ERRORS).sort(), ['already', 'forbidden', 'not-found', 'reported']);
  for (const line of Object.values(CANCEL_ERRORS)) assert.ok(line.length > 0);
  const result = read('cancel-lesson.tsx');
  assert.match(result, /Object\.hasOwn\(CANCEL_ERRORS, q\.error\)/);
  // A claimed charge and a calendar event left behind each get their own line.
  assert.match(result, /q\.cancelled === "claimed"/);
  assert.match(result, /P\.cancelledClaimed/);
  assert.match(result, /q\.calendar === "failed" && .*P\.cancelCalendarFailed/);
  assert.match(TUTOR_PAGES_COPY.cancelledClaimed, /בדקו אם הכסף הגיע/);
  assert.match(TUTOR_PAGES_COPY.cancelCalendarFailed, /ידנית/);
});

test('a wrong "paid" has an undo on the payments page', () => {
  const src = read('payments/page.tsx');
  assert.match(src, /value="reopen"/);
  assert.match(src, /q\.done === "paid" && charge !== null/);
  assert.match(src, /Object\.hasOwn\(DONE, q\.done\)/);
  assert.ok(TUTOR_PAGES_COPY.undoPaid && TUTOR_PAGES_COPY.doneReopened);
});
