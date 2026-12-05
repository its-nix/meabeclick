// One synthetic lesson, end to end over the real HTTP routes and the simulated Google adapter:
// intake and booking, the drafted native lesson held behind the owner gate, the tutor's
// confirmation releasing it through the Sheet, the family opening it, the child practising,
// and the recorded result reaching the next lesson only as evidence. Nothing here is student data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login, familySession } from './harness.mjs';
import { simulatedGoogle, homeworkAccounts } from '../simulated-lesson-review.mjs';
import { post } from './report-native-fixture.mjs';

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Intake through /api/book for a lesson next week, inside the preparation horizon the review needs. */
function book(baseUrl, cookie, weeksAhead = 1) {
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + weeksAhead * 7 + (8 - start.getUTCDay()) % 7);
  start.setUTCHours(8, 0, 0, 0);
  const end = new Date(start.getTime() + 90 * 60_000);
  return fetch(`${baseUrl}/api/book`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ name: 'יובל כהן', subject: 'מתמטיקה', level: 'כיתה ט', phone: '0501234567', email: 'orit@example.com',
      intake: { schoolTopics: 'הסתברות' }, durationMin: 90, start: start.toISOString(), end: end.toISOString() }),
  }).then(r => r.json());
}

test('intake to next lesson: the tutor confirmation releases the drafted lesson and only recorded evidence moves forward', async t => {
  const google = await simulatedGoogle(t);
  const { baseUrl, dbPath, dataDir, stop } = await startServer({
    env: { ...google.env, NATIVE_STUDENT_DELIVERY_ENABLED: 'true', NATIVE_PREP_HORIZON_HOURS: String(14 * 24) },
  });
  const localLink = link => link.replace(google.env.SITE_URL, baseUrl);
  try {
    const booked = await book(baseUrl);
    assert.ok(booked.portal?.code, 'intake answers with a family portal code');
    const parent = await familySession(localLink(booked.portal.link));
    const share = await (await fetch(`${baseUrl}/api/student-link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: parent }, body: JSON.stringify({ code: booked.portal.code }),
    })).json();
    const child = await familySession(localLink(share.link));
    const tutor = await login(baseUrl);

    const seed = new DatabaseSync(dbPath);
    const { id: studentId } = seed.prepare('SELECT id FROM students_v2 WHERE code=?').get(booked.portal.code);
    const { id: bookingId } = seed.prepare('SELECT id FROM bookings_v2 LIMIT 1').get();
    seed.close();

    // Publication includes rendering the synthetic deck.
    const review = await google.review({ bookingId, studentId, dbPath, baseUrl, dataDir, publicationMs: 180_000 });
    const get = (path, cookie) => fetch(`${baseUrl}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
    const gamePath = `/app/student/games/${bookingId}/axis-game`;
    assert.equal((await get(gamePath, child)).status, 404, 'a draft is not playable before the tutor confirms');
    assert.equal(review.documentRequest(review.homeworkUrl, homeworkAccounts.student).status, 403,
      'the draft homework is private before the tutor confirms');

    // The lesson has happened: age the booking the same way the report tests do, then file.
    const aged = new DatabaseSync(dbPath);
    aged.prepare(`UPDATE bookings_v2 SET start='2026-01-05T10:00:00.000Z', "end"='2026-01-05T11:30:00.000Z' WHERE id=?`).run(bookingId);
    const agedJob = aged.prepare('SELECT id, snapshot FROM native_lesson_jobs WHERE booking_id=?').get(bookingId);
    aged.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?')
      .run(JSON.stringify({ ...JSON.parse(String(agedJob.snapshot)), start: '2026-01-05T10:00:00.000Z' }), agedJob.id);
    const job = aged.prepare('SELECT id, bundle FROM native_lesson_jobs WHERE booking_id=?').get(bookingId);
    const booking = aged.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
    aged.close();
    const receipt = JSON.parse(String(job.bundle));
    const binding = sha([Number(job.id), bookingId, booking.student_id, booking.enrollment_id, booking.start, receipt]);
    const prefix = `native-${job.id}`;

    const reportPage = await (await get('/app/report/' + bookingId, tutor)).text();
    const reportData = await get('/api/frontend/report/' + bookingId, tutor);
    assert.equal(reportData.status, 200);
    const { nativeSource } = await reportData.json();
    const token = nativeSource?.token ?? '';
    assert.match(token, /^[a-f0-9]{64}$/, 'the current native source is verified before confirmation');
    assert.ok(reportPage.includes(token), 'the normal report page carries the same token');
    const objectives = JSON.parse(String(agedJob.snapshot)).authored.bundle.objectives;

    const filed = await post(`${baseUrl}/api/reports`, {
      bookingId, expectedFiling: 0, coverage: { source: 'native', selection: 'current', confirmed: true, token,
        topics: objectives.map(o => ({ objectiveId: o.id, covered: true, comment: null })) }, note: 'נתקעה בשאלה ראשונה', entries: [],
      delivery: {homeworkToken:sha([receipt.homework.id,'1',sha([])]), materialIds: [`${prefix}-homework`, `${prefix}-games-file`], binding },
    }, tutor);
    assert.equal(filed.status, 200, await filed.clone().text());
    const reported = await filed.json();
    assert.equal(reported.delivery?.status, 'applied', JSON.stringify(reported.delivery));
    assert.deepEqual(reported.delivery.materialIds.sort(), [`${prefix}-games-file`, `${prefix}-homework`].sort());

    assert.equal(review.documentRequest(review.homeworkUrl, homeworkAccounts.student).status, 200,
      'the student can open the same homework document after the tutor confirms');

    const released = await get(gamePath, child);
    assert.equal(released.status, 200, 'the confirmed lesson opens for the child');
    const attempt = { version: review.version, taskId: 'axis-1', action: 'attempt', input: '38', eventId: 'e-loop-1', studentId: 999 };
    const answer = await fetch(`${baseUrl}/api/student-games/${bookingId}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: child }, body: JSON.stringify(attempt),
    });
    assert.equal(answer.status, 200);
    assert.equal((await answer.json()).correct, true);

    const check = new DatabaseSync(dbPath, { readOnly: true });
    check.exec('PRAGMA busy_timeout=5000');
    try {
      const homework = check.prepare('SELECT d.homework_id FROM native_homework_delivery d JOIN homework h ON h.id=d.homework_id WHERE h.booking_id=? AND d.ready=1').get(bookingId);
      assert.ok(homework?.homework_id);
      const patch = (path, cookie, body) => fetch(baseUrl + path, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
      });
      assert.equal((await patch('/api/portal/' + booked.portal.code + '/homework', child, {
        id: homework.homework_id, submitted: true,
      })).status, 200);
      assert.equal((await patch('/api/students/' + booked.portal.code + '/activity', tutor, {
        kind: 'homework', id: homework.homework_id, grade: 'redo',
      })).status, 200);

      const portal = await get('/api/portal/' + booked.portal.code, parent);
      assert.equal(portal.status, 200);
      const familyView = await portal.json();
      assert.equal(familyView.homework.find(h => h.id === homework.homework_id)?.grade, 'redo');
      assert.deepEqual([familyView.progress.kind, familyView.progress.done, familyView.progress.total], ['homework', 1, 1]);

      const next = await book(baseUrl, parent, 2);
      assert.equal(next.portal?.code, booked.portal.code);
      const later = check.prepare('SELECT id FROM bookings_v2 WHERE student_id=? AND id!=?').all(studentId, bookingId);
      assert.equal(later.length, 1);
      const response = await get('/api/native-lessons/' + later[0].id, tutor);
      assert.equal(response.status, 200);
      const { job: nextJob } = await response.json();
      const brief = nextJob.snapshot.brief;
      assert.equal(brief.familyReported.schoolTopics, 'הסתברות');
      assert.equal(brief.readiness, 'unknown');
      assert.deepEqual(brief.reports.map(r => r.bookingId), [bookingId]);
      assert.deepEqual(brief.homework.map(h => [h.submitted, h.grade]), [[true, 'redo']]);
      assert.deepEqual(brief.practice.map(p => [p.gameId, p.outcome]), [['axis-game', 'correct']]);
      const plays = check.prepare('SELECT student_id, booking_id, outcome FROM native_results').all();
      assert.deepEqual(plays.map(r => [Number(r.student_id), Number(r.booking_id), r.outcome]), [[studentId, bookingId, 'correct']]);
      assert.equal(check.prepare("SELECT count(*) AS n FROM plan_events WHERE type='status'").get().n, 0,
        'a play is evidence, not a tutor judgement: no plan status is written');
    } finally { check.close(); }
  } finally { await stop(); }
});
