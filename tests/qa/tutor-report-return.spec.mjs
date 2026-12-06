import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { tutorCookie } from '../characterization/tutor-scope-fixture.mjs';

for (const transfer of [false,true]) test(
  'learning: report returns to the dashboard after ' + (transfer ? 'enrollment transfer during filing' : 'a substitute lesson'), async ({ qa }) => {
  const db = new DatabaseSync(qa.dbPath);
  let booking;
  try {
    booking = db.prepare('SELECT id,enrollment_id FROM bookings_v2 WHERE student_id=?').get(qa.learner.studentId);
    db.prepare('UPDATE enrollments SET teacher_id=? WHERE id=?').run(transfer ? 2 : 1, booking.enrollment_id);
    if (transfer) db.exec(`CREATE TRIGGER transfer_after_filing AFTER INSERT ON lesson_report_notes BEGIN
      UPDATE enrollments SET teacher_id=1 WHERE id=(SELECT enrollment_id FROM lesson_reports WHERE id=NEW.report_id);
      END`);
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    db.prepare('UPDATE bookings_v2 SET teacher_id=2,start=?,end=? WHERE id=?').run(yesterday, yesterday, booking.id);
  } finally { db.close(); }
  const page = await qa.page('anonymous');
  await page.context().addCookies([{ name: 'maab_session', value: tutorCookie(2).split('=')[1], url: qa.browserUrl }]);
  const note = page.getByPlaceholder('הערה על השיעור (לא חובה)');
  const reportUrl = '/app/report/' + booking.id;
  if (transfer) {
    await page.goto(reportUrl);
  } else {
    // Hold hydration so the SSR form cannot accept a note that initialization would erase.
    let resume;
    const scripts = new Promise(resolve => { resume = resolve; });
    const hold = async route => {
      await scripts;
      await route.fallback();
    };
    // SvelteKit and Next.js serve their client scripts from different paths.
    await page.route('**/_app/immutable/**/*.js', hold);
    await page.route('**/_next/static/**/*.js', hold);
    await page.goto(reportUrl, { waitUntil: 'commit' });
    try {
      await expect(note).toBeVisible();
      await expect(note).toBeDisabled();
    } finally { resume(); }
  }
  await note.fill('Substitute report');
  const destinations = [];
  page.on('request', req => destinations.push(new URL(req.url()).pathname));
  await page.getByRole('button', { name: 'שליחת הדיווח' }).click();
  await expect(page).toHaveURL(qa.browserUrl + '/app/dashboard');
  expect(destinations.some(path => path.startsWith('/app/plan/'))).toBe(false);
  expect(qa.row('SELECT note FROM lesson_reports WHERE booking_id=?', booking.id).note).toBe('Substitute report');
});

test('learning: report opens the subject saved on a reassigned booking', async ({ qa }) => {
  const db = new DatabaseSync(qa.dbPath);
  try {
    const booking = db.prepare('SELECT id,enrollment_id FROM bookings_v2 WHERE student_id=?').get(qa.learner.studentId);
    db.prepare('UPDATE enrollments SET teacher_id=2 WHERE id=?').run(booking.enrollment_id);
    const at = new Date(Date.now()-86400000).toISOString();
    db.prepare('UPDATE bookings_v2 SET teacher_id=2,start=?,end=? WHERE id=?').run(at,at,booking.id);
    const second = db.prepare("INSERT INTO enrollments(student_id,teacher_id,subject) VALUES (?,2,'English')").run(qa.learner.studentId);
    const page = await qa.page('anonymous');
    await page.context().addCookies([{name:'maab_session',value:tutorCookie(2).split('=')[1],url:qa.browserUrl}]);
    await page.goto('/app/report/'+booking.id);
    await page.getByPlaceholder('הערה על השיעור (לא חובה)').fill('New subject note');
    db.prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(second.lastInsertRowid,booking.id);
    await page.getByRole('button',{name:'שליחת הדיווח'}).click();
    await expect(page).toHaveURL(url => url.pathname === '/app/plan/'+qa.learner.code && url.searchParams.get('subject') === 'English' && url.searchParams.get('filter') === 'changed');
    expect(qa.row('SELECT enrollment_id FROM lesson_reports WHERE booking_id=?',booking.id).enrollment_id).toBe(Number(second.lastInsertRowid));
  } finally {db.close();}
});
