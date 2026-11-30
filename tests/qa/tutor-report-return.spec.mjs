import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { tutorCookie } from '../characterization/tutor-scope-fixture.mjs';

test('learning: substitute files a report and returns to the dashboard', async ({ qa }) => {
  const db = new DatabaseSync(qa.dbPath);
  let booking;
  try {
    booking = db.prepare('SELECT id,enrollment_id FROM bookings_v2 WHERE student_id=?').get(qa.learner.studentId);
    db.prepare('UPDATE enrollments SET teacher_id=1 WHERE id=?').run(booking.enrollment_id);
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    db.prepare('UPDATE bookings_v2 SET teacher_id=2,start=?,end=? WHERE id=?').run(yesterday, yesterday, booking.id);
  } finally { db.close(); }
  const page = await qa.page('anonymous');
  await page.context().addCookies([{ name: 'maab_session', value: tutorCookie(2).split('=')[1], url: qa.browserUrl }]);
  await page.goto('/app/report/' + booking.id);
  await page.getByPlaceholder('הערה על השיעור (לא חובה)').fill('Substitute report');
  const destinations = [];
  page.on('request', req => destinations.push(new URL(req.url()).pathname));
  await page.getByRole('button', { name: 'שליחת הדיווח' }).click();
  await expect(page).toHaveURL(qa.browserUrl + '/app/dashboard');
  expect(destinations.some(path => path.startsWith('/app/plan/'))).toBe(false);
  expect(qa.row('SELECT note FROM lesson_reports WHERE booking_id=?', booking.id).note).toBe('Substitute report');
});
