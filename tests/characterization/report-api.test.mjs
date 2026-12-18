// Filing a report is the one write in the product that records a judgement
// about a child from outside the plan page, so these pin who may do it and
// what a malformed one does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tutorCookie } from './tutor-scope-fixture.mjs';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, login, familySession } from './harness.mjs';
import { openReportDatabase, book, post, pastLesson, nativeLesson } from './report-native-fixture.mjs';
import { bookableSlot } from '../booking-slot.mjs';

/** A child's own session, which is what /app/student serves — a parent's
 *  account-level session is redirected to /app/parent instead. Mirrors
 *  sign-out.test.mjs's studentSession helper. */
async function studentSession(baseUrl, parentCookie, code) {
  const share = await (await fetch(`${baseUrl}/api/student-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: parentCookie },
    body: JSON.stringify({ code }),
  })).json();
  return familySession(share.link);
}

/** Books a lesson in the past with NO enrollment on it at all — migration
 *  006's shape for a student with more than one subject, where the booking
 *  cannot be resolved to one enrollment. */
async function pastLessonWithNoEnrollment(baseUrl, dbPath) {
  const booked = await book(baseUrl);
  const cookie = await login(baseUrl);

  const db = openReportDatabase(dbPath);
  db.prepare(`UPDATE bookings_v2 SET start = '2026-01-05T10:00:00.000Z', "end" = '2026-01-05T11:30:00.000Z', enrollment_id = NULL`).run();
  const bookingId = Number(db.prepare(`SELECT id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get().id);
  db.close();

  return { booked, cookie, bookingId };
}

test('the owner teaching a booking files its skill assessment when another tutor owns the enrollment', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId, skill } = await pastLesson(baseUrl, dbPath);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    try {
      const owner = db.prepare("SELECT id FROM teachers WHERE role='owner' AND active=1").get();
      const other = db.prepare("INSERT INTO teachers (name, active) VALUES ('Enrollment tutor', 1)").run();
      db.prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.id, bookingId);
      const changed = db.prepare(`UPDATE enrollments SET teacher_id=?
        WHERE id=(SELECT enrollment_id FROM bookings_v2 WHERE id=?)`).run(other.lastInsertRowid, bookingId);
      assert.equal(changed.changes, 1);
    } finally { db.close(); }
    const res = await post(`${baseUrl}/api/reports`, {
      bookingId, note: 'נתקעה בשברים', entries: [{ nodeId: skill.id, status: 'guided' }],
    }, cookie);
    assert.equal(res.status, 200);

    const body = await res.json();
    assert.equal(body.report.note, 'נתקעה בשברים');
    assert.equal(body.tree[0].branches[0].skills[0].status, 'guided');
    const written = body.events.filter(e => e.type === 'status');
    assert.equal(written.length, 1);
    assert.equal(written[0].source, 'report');
  } finally { await stop(); }
});

test('a note-only report is accepted', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId } = await pastLesson(baseUrl, dbPath);
    const res = await post(`${baseUrl}/api/reports`, { bookingId, note: 'שיחה בלבד', entries: [] }, cookie);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).report.note, 'שיחה בלבד');
  } finally { await stop(); }
});

test('a note-only report on an enrollment-less booking succeeds (item 1)', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId } = await pastLessonWithNoEnrollment(baseUrl, dbPath);
    const res = await post(`${baseUrl}/api/reports`, { bookingId, note: 'שיחה בלבד', entries: [] }, cookie);
    assert.equal(res.status, 200, 'a note-only report must land, not 500');
    assert.equal((await res.json()).report.note, 'שיחה בלבד');
  } finally { await stop(); }
});

test('the same enrollment-less booking with an entry is a 400, never a 500', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId } = await pastLessonWithNoEnrollment(baseUrl, dbPath);
    const res = await post(`${baseUrl}/api/reports`, {
      bookingId, note: null, entries: [{ nodeId: 1, status: 'guided' }],
    }, cookie);
    assert.equal(res.status, 400, 'no plan exists to validate the entry against');
    assert.equal((await post(`${baseUrl}/api/reports`, {
      bookingId, expectedFiling: 0, coveredSkillIds: [1],
    }, cookie)).status, 400);
    const body = await res.json();
    assert.doesNotMatch(JSON.stringify(body), new RegExp(String(bookingId)), 'the booking id must not leak into the response');
  } finally { await stop(); }
});

test('a lesson that has not happened yet cannot be reported', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const booked = await book(baseUrl);
    const cookie = await login(baseUrl);
    await post(`${baseUrl}/api/plans`, {
      code: booked.portal.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'בגרות',
    }, cookie);
    // The booking is still to come and was never aged.
    const res = await post(`${baseUrl}/api/reports`, { bookingId: 1, note: 'מוקדם מדי', entries: [] }, cookie);
    assert.equal(res.status, 400);
  } finally { await stop(); }
});

test('a lesson recorded with a non-UTC offset end can be reported once it has passed', async () => {
  // /api/book stores start/end with the client's original offset, not
  // normalized to UTC. A naive string comparison against `new
  // Date().toISOString()` (always "Z") reads an offset-formatted end as
  // still in the future whenever its digits happen to sort later — exactly
  // what a true instant a couple of hours ago, expressed in +03:00, does.
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const booked = await book(baseUrl);
    const cookie = await login(baseUrl);
    await post(`${baseUrl}/api/plans`, {
      code: booked.portal.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'בגרות',
    }, cookie);

    const offsetIso = (d, offsetHours = 3) =>
      `${new Date(d.getTime() + offsetHours * 3600 * 1000).toISOString().replace('Z', '')}+${String(offsetHours).padStart(2, '0')}:00`;
    const trueEnd = new Date(Date.now() - 2 * 60 * 60 * 1000);   // 2h ago, truly
    const trueStart = new Date(trueEnd.getTime() - 90 * 60 * 1000);

    const db = openReportDatabase(dbPath);
    db.prepare(`UPDATE bookings_v2 SET start = ?, "end" = ?`).run(offsetIso(trueStart), offsetIso(trueEnd));
    const bookingId = Number(db.prepare(`SELECT id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get().id);
    db.close();

    const res = await post(`${baseUrl}/api/reports`, { bookingId, note: 'הסתיים לפני שעתיים', entries: [] }, cookie);
    assert.equal(res.status, 200, 'a lesson that truly ended must not read as still in progress');
  } finally { await stop(); }
});

test('malformed entries are refused, and nothing is written', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId, skill } = await pastLesson(baseUrl, dbPath);
    const url = `${baseUrl}/api/reports`;

    assert.equal((await post(url, { bookingId, entries: [{ nodeId: skill.id, status: 'mastered' }] }, cookie)).status, 400);
    assert.equal((await post(url, { bookingId, entries: [{ nodeId: skill.id }] }, cookie)).status, 400, 'a ticked skill with no status');
    assert.equal((await post(url, { bookingId, note: 'x'.repeat(2001), entries: [] }, cookie)).status, 400);
    assert.equal((await post(url, { bookingId: 999999, entries: [] }, cookie)).status, 404);
    assert.equal((await post(url, { bookingId, entries: [{ nodeId: 999999, status: 'guided' }] }, cookie)).status, 404);

    // After every refusal, the lesson is still unreported.
    const db = openReportDatabase(dbPath);
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM lesson_reports`).get().n, 0);
    db.close();
  } finally { await stop(); }
});

test("a node from another student's plan is refused", async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const mine = await pastLesson(baseUrl, dbPath);
    const theirs = await book(baseUrl, {
      name: 'דנה לוי', email: 'dana@example.com',
      ...bookableSlot({ day: 3, minutes: 90 }),
    });
    const other = await (await post(`${baseUrl}/api/plans`, {
      code: theirs.portal.code, subject: 'מתמטיקה', templateId: 'math-4u', goal: 'בגרות',
    }, mine.cookie)).json();
    const foreign = other.tree[0].branches[0].skills[0];

    const res = await post(`${baseUrl}/api/reports`, {
      bookingId: mine.bookingId, entries: [{ nodeId: foreign.id, status: 'guided' }],
    }, mine.cookie);
    assert.equal(res.status, 404, "one lesson's report may not move another student's plan");
    assert.equal((await post(`${baseUrl}/api/reports`, {
      bookingId: mine.bookingId, expectedFiling: 0, coveredSkillIds: [foreign.id],
    }, mine.cookie)).status, 404);
  } finally { await stop(); }
});

test('filing is tutor-only', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { booked, bookingId, cookie } = await pastLesson(baseUrl, dbPath);
    const family = await familySession(booked.portal.link);
    for (const who of [undefined, family]) {
      assert.equal((await post(`${baseUrl}/api/reports`, { bookingId, entries: [] }, who)).status, 401);
    }
    assert.equal((await post(`${baseUrl}/api/reports`, { bookingId, entries: [] }, cookie)).status, 200);
  } finally { await stop(); }
});

test('no report reaches the family', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { booked, bookingId, cookie } = await pastLesson(baseUrl, dbPath);
    const family = await familySession(booked.portal.link);
    const filed = await post(`${baseUrl}/api/reports`, {
      bookingId, note: 'הערה פנימית', entries: [], expectedFiling: 0,
      coverage: { source: 'manual', topics: [
        { title: 'PRIVATE-REPORT-TOPIC', covered: true, comment: 'PRIVATE-REPORT-COMMENT' },
      ] },
    }, cookie);
    assert.equal(filed.status, 200);
    const student = await studentSession(baseUrl, family, booked.portal.code);

    for (const { url, session } of [
      { url: `${baseUrl}/api/portal/${booked.portal.code}?kind=parent`, session: family },
      { url: `${baseUrl}/api/portal/${booked.portal.code}?kind=student`, session: family },
      { url: `${baseUrl}/app/parent`, session: family },
      { url: `${baseUrl}/app/student?s=${booked.portal.code}`, session: student },
    ]) {
      const text = await (await fetch(url, { headers: { Cookie: session } })).text();
      assert.doesNotMatch(text, /הערה פנימית|PRIVATE-REPORT-(TOPIC|COMMENT)/, `${url} leaked private report data`);
    }
  } finally { await stop(); }
});

test('a report records taught plan skills separately from topics and assessments', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId, skill, planId } = await pastLesson(baseUrl, dbPath);
    const db = openReportDatabase(dbPath);
    try {
      const assessed = db.prepare("SELECT id, title FROM plan_nodes WHERE plan_id = ? AND kind = 'skill' AND id != ? LIMIT 1")
        .get(planId, skill.id);
      const topic = db.prepare("SELECT id FROM plan_nodes WHERE plan_id = ? AND kind = 'topic' LIMIT 1").get(planId);
      const url = `${baseUrl}/api/reports`;
      const input = {
        bookingId, expectedFiling: 0, entries: [{ nodeId: assessed.id, status: 'guided' }],
        coverage: { source: 'manual', topics: [{ title: assessed.title, covered: true, comment: 'PRIVATE-SKILL-TEST' }] },
        coveredSkillIds: [skill.id, skill.id],
      };
      for (const [ids, status] of [[null, 400], [[String(skill.id)], 400], [[topic.id], 400], [[999999], 404]]) {
        assert.equal((await post(url, { ...input, coveredSkillIds: ids }, cookie)).status, status);
      }
      assert.equal(db.prepare('SELECT count(*) AS count FROM lesson_reports').get().count, 0);

      const filed = await post(url, input, cookie);
      assert.equal(filed.status, 200);
      const body = await filed.json();
      const byId = (response, id) => response.tree.flatMap(t => t.branches.flatMap(b => b.skills)).find(s => s.id === id);
      assert.ok(byId(body, skill.id).coveredAt, 'a taught skill needs no assessment');
      assert.equal(byId(body, skill.id).status, 'not_checked');
      assert.equal(byId(body, assessed.id).status, 'guided');
      assert.equal(byId(body, assessed.id).coveredAt, null, 'an assessment or matching free-text title does not mark a skill taught');
      assert.doesNotMatch(JSON.stringify(body.events), /PRIVATE-SKILL-TEST/);

      const filingId = () => db.prepare('SELECT max(id) AS id FROM lesson_report_notes WHERE report_id = ?').get(body.report.id).id;
      const page = await fetch(`${baseUrl}/app/report/${bookingId}`, { headers: { Cookie: cookie } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /<input\b(?=[^>]*\btype="checkbox")(?=[^>]*\schecked(?:=""|\s|\/?>))(?=[^>]*\baria-label="נלמד בשיעור:)[^>]*>/,
        'the correction form shows the saved taught skill already checked');

      const noteEdit = { ...input, expectedFiling: filingId(), coveredSkillIds: undefined, entries: [] };
      assert.equal((await post(url, noteEdit, cookie)).status, 200);
      const sameCoverage = await post(url, { ...noteEdit, expectedFiling: filingId(), coveredSkillIds: [skill.id] }, cookie);
      assert.equal(sameCoverage.status, 200);
      assert.equal((await sameCoverage.json()).events.filter(e => e.type === 'covered').length, 1);

      // Coverage from the plan itself survives clearing this report.
      const planEvent = await post(`${baseUrl}/api/plans/${planId}/events`, { type: 'covered', nodeId: skill.id }, cookie);
      assert.equal(planEvent.status, 200);
      const clear = { ...noteEdit, expectedFiling: filingId(), coveredSkillIds: [] };
      const correction = await post(url, clear, cookie);
      assert.equal(correction.status, 200);
      const corrected = await correction.json();
      assert.ok(byId(corrected, skill.id).coveredAt);
      const reportEvents = corrected.events.filter(e => e.type === 'covered' && e.report_id === body.report.id);
      assert.equal(reportEvents.length, 2);
      assert.equal(reportEvents[1].corrects, reportEvents[0].id);
      assert.equal(byId(corrected, assessed.id).status, 'guided');
      assert.equal((await post(url, clear, cookie)).status, 409);
    } finally { db.close(); }
  } finally { await stop(); }
});

test('manual coverage re-filing rejects stale forms and keeps coverage tutor-only', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { cookie, bookingId } = await pastLesson(baseUrl, dbPath);
    const url = `${baseUrl}/api/reports`;
    const report = { bookingId, expectedFiling: 0, entries: [],
      coverage: { source: 'manual', topics: [
        { title: 'חזקות', covered: false, comment: 'PRIVATE-COVERAGE-EXAMPLE' },
      ] },
    };
    assert.equal((await post(url, report, cookie)).status, 200);
    assert.equal((await post(url, report, cookie)).status, 409);
    assert.equal((await post(url, report)).status, 401);
    const pageUrl = `${baseUrl}/app/report/${bookingId}`;
    const tutor = await fetch(pageUrl, { headers: { Cookie: cookie } });
    assert.match(await tutor.text(), /PRIVATE-COVERAGE-EXAMPLE/);
    const publicPage = await fetch(pageUrl, { redirect: 'manual' });
    assert.equal(publicPage.status, process.env.MEABECLICK_TEST_RUNTIME === 'next' ? 307 : 302);
    assert.equal(publicPage.headers.get('location'), `/login?next=${encodeURIComponent(`/app/report/${bookingId}`)}`);
    assert.doesNotMatch(await publicPage.text(), /PRIVATE-COVERAGE-EXAMPLE/);
  } finally { await stop(); }
});

test('filing a native report rechecks the displayed Drive version and preserves the filed version', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'report-drive-'));
  const workspacePath = join(dir, 'workspace.json');
  let slides, onSlidesRead;
  const slidesServer = createServer((_request, response) => {
    onSlidesRead?.();
    response.end(JSON.stringify(slides));
  });
  await new Promise(resolve => slidesServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => slidesServer.close(resolve)));
  const workspace = { version: 1, ownerEmail: 'owner@example.test', projectFolderId: 'project12345',
    learningFolderId: 'learning12345', spreadsheetId: 'spreadsheet12345', templatesFolderId: 'templates12345',
    libraryFolderId: 'library12345', studentsFolderId: 'students12345', reviewFolderId: 'review12345',
    studentProfileTemplateId: 'profile12345', lessonBriefTemplateId: 'brief12345' };
  const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  await writeFile(workspacePath, JSON.stringify(workspace));
  const { baseUrl, dbPath, stop } = await startServer({ fakeGoogle: true, env: {
    LEARNING_GOOGLE_CLIENT_ID: 'synthetic-learning-client', LEARNING_GOOGLE_CLIENT_SECRET: 'synthetic-learning-secret',
    LEARNING_GOOGLE_WORKSPACE_FILE: workspacePath, LEARNING_GOOGLE_TOKEN_KEY: 'ab'.repeat(32),
    FAKE_REPORT_SLIDES_PORT: String(slidesServer.address().port),
  } });
  try {
    const { bookingId, cookie, booked, skill } = await pastLesson(baseUrl, dbPath);
    const connect = await fetch(baseUrl + '/api/frontend/library/connection?action=connect', {
      method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: baseUrl },
    });
    assert.equal(connect.status, 200);
    const state = new URL((await connect.json()).destination).searchParams.get('state');
    const browser = connect.headers.getSetCookie()[0].split(';')[0];
    const complete = await fetch(baseUrl + '/auth/google/callback?' + new URLSearchParams({
      state, code: 'learning.synthetic-code', picked_file_ids: workspace.learningFolderId,
    }), { redirect: 'manual', headers: { Cookie: cookie + '; ' + browser } });
    assert.equal(complete.headers.get('location'), '/app/library/connection');

    const db = openReportDatabase(dbPath);
    try {
      // The running server also writes to this fixture database.
      db.exec('PRAGMA busy_timeout=5000');
      const booking = db.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
      const bundle = { objectives: [{ id: 'exponents', title: 'חזקות' }] };
      const version = sha(bundle);
      const receipt = { version: 1, state: 'draft', sourceHash: '9'.repeat(64),
        reviewFolderId: 'report-synthetic-folder', slides: { id: 'report-synthetic-slides' },
        homework: { id: 'report-synthetic-homework' }, notesLocation: 'slides',
        provenance: { bundleVersion: version } };
      const snapshot = { bookingId, studentId: booking.student_id, enrollmentId: booking.enrollment_id,
        start: booking.start, authored: { version, bundle } };
      db.prepare(`UPDATE native_lesson_jobs SET state='review', snapshot=?, bundle=?, approved_release_id=?
        WHERE booking_id=?`).run(JSON.stringify(snapshot), JSON.stringify(receipt), 'student-game-only', bookingId);
      const binding = sha([db.prepare('SELECT id FROM native_lesson_jobs WHERE booking_id=?').get(bookingId).id,
        bookingId, booking.student_id, booking.enrollment_id, booking.start, receipt]);
      const meta = { id: receipt.slides.id, name: 'מצגת בדיקה', modifiedTime: '2026-07-01T10:00:00Z',
        mimeType: 'application/vnd.google-apps.presentation', parents: [receipt.reviewFolderId],
        owners: [{ emailAddress: workspace.ownerEmail }], permissions: [{ type: 'user' }], trashed: false,
        appProperties: { meaCentralScope: sha(['meabeclick-central-v1', workspace.ownerEmail, workspace.learningFolderId]) } };
      const setVersion = version => { slides = { ...meta, version }; };
      const pagePath = baseUrl + '/app/report/' + bookingId;
      const url = baseUrl + '/api/reports';
      const body = { bookingId, expectedFiling: 0, entries: [], coveredSkillIds: [skill.id], coverage: {
        source: 'native', selection: 'current', confirmed: true,
        token: sha([binding, '5']), topics: [{ objectiveId: 'exponents', covered: false, comment: 'PRIVATE-PIN-COMMENT' }],
      } };
      await setVersion('5');
      const reportPage = await fetch(pagePath, { headers: { Cookie: cookie } });
      const html = await reportPage.text();
      assert.equal(reportPage.status, 200);
      assert.match(html, /הגרסה הנוכחית של המצגת/);
      assert.ok(html.includes(body.coverage.token));
      assert.ok(html.includes(receipt.homework.id), 'only the tutor sees the exact Doc to approve');
      const family = await familySession(booked.portal.link);
      const parentPortal = () => fetch(`${baseUrl}/api/portal/${booked.portal.code}?kind=parent`,
        { headers: { Cookie: family } }).then(res => res.json());
      assert.equal((await post(url, body, family)).status, 401);
      assert.equal((await post(url, { ...body, coverage: { ...body.coverage, confirmed: false } }, cookie)).status, 409);
      await setVersion('6');
      assert.equal((await post(url, body, cookie)).status, 409);
      assert.equal((await post(url, { ...body, coverage: { ...body.coverage, token: 'student-game-only' } }, cookie)).status, 409);
      assert.equal(db.prepare('SELECT count(*) AS count FROM lesson_reports').get().count, 0);

      body.coverage.token = sha([binding, '6']);
      const filed = await post(url, body, cookie);
      assert.equal(filed.status, 200);
      assert.ok((await filed.json()).tree[0].branches[0].skills[0].coveredAt);
      const parent = await parentPortal();
      assert.deepEqual(parent.progress.seen.covered, [skill.title]);
      assert.doesNotMatch(JSON.stringify(parent), /PRIVATE-PIN-COMMENT|report-synthetic-slides/);
      const first = db.prepare('SELECT * FROM lesson_report_notes').get();
      assert.equal(JSON.parse(first.teaching_coverage).coverage.bundle.slides.version, '6');

      await setVersion('7');
      const correction = { ...body, expectedFiling: first.id, coveredSkillIds: [],
        coverage: { ...body.coverage, selection: 'saved', confirmed: false } };
      const corrected = await post(url, correction, cookie);
      assert.equal(corrected.status, 200);
      assert.equal((await corrected.json()).tree[0].branches[0].skills[0].coveredAt, null);
      assert.deepEqual((await parentPortal()).progress.seen.covered, []);
      assert.deepEqual(db.prepare('SELECT teaching_coverage FROM lesson_report_notes ORDER BY id').all()
        .map(row => JSON.parse(row.teaching_coverage).coverage.bundle.slides.version), ['6', '6']);
      const familyView = await fetch(baseUrl + '/app/parent', { headers: { Cookie: family } });
      assert.doesNotMatch(await familyView.text(), /PRIVATE-PIN-COMMENT|report-synthetic-slides/);

      // Transfer the enrollment while the API is waiting for Drive metadata.
      // The booking remains with the reporting tutor, who may still file a note.
      db.prepare('UPDATE bookings_v2 SET teacher_id=2 WHERE id=?').run(bookingId);
      db.prepare('UPDATE enrollments SET teacher_id=2 WHERE id=?').run(booking.enrollment_id);
      let transferred = false;
      onSlidesRead = () => {
        db.prepare('UPDATE enrollments SET teacher_id=1 WHERE id=?').run(booking.enrollment_id);
        transferred = true;
      };
      const latest = db.prepare('SELECT max(id) AS id FROM lesson_report_notes WHERE report_id=?').get(first.report_id);
      const noteOnly = await post(url, {
        ...body, expectedFiling: latest.id, note: 'Lesson completed', coveredSkillIds: undefined,
        coverage: { ...body.coverage, token: sha([binding, '7']) },
      }, tutorCookie(2));
      assert.ok(transferred);
      assert.equal(noteOnly.status, 200);
      const response = await noteOnly.json();
      assert.equal(response.report.note, 'Lesson completed');
      assert.deepEqual([response.plan, response.tree, response.events], [null, [], []]);
    } finally { db.close(); }
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});


test('a native report opens prepopulated and one confirmation records delivery behind the owner gate', async () => {
  const n = await nativeLesson();
  try {
    const { baseUrl, cookie, bookingId, skill, db, jobId } = n;
    const family = await familySession(n.booked.portal.link);
    const html = await (await fetch(baseUrl + '/app/report/' + bookingId, { headers: { Cookie: cookie } })).text();
    const reportData = await fetch(baseUrl + '/api/frontend/report/' + bookingId, { headers: { Cookie: cookie } });
    assert.equal(reportData.status, 200);
    const data = await reportData.json();
    assert.equal(data.defaultMode, 'current', 'the verified deck is the default source');
    assert.deepEqual(data.coveredSkillIds, [skill.id], 'the planned objective’s skill is preselected');
    assert.deepEqual(data.objectiveSkills, { planned: skill.id, extra: null });
    assert.match(html, /יכולת בתכנית/);
    assert.match(html, /מסירה לתלמיד\/ה/);
    assert.match(html, /ממתינה להפעלה על ידי הבעלים/);
    assert.match(html, /שיעורי בית · חוקי חזקות/);
    assert.ok(html.includes(n.homeworkToken), 'the tutor form carries the exact Doc version token');
    assert.doesNotMatch(html, /statusChoice|with_help"\s*selected/);

    const body = { bookingId, expectedFiling: 0, entries: [{ nodeId: skill.id, status: 'needs_review' }], coveredSkillIds: [skill.id],
      note: 'PRIVATE-TUTOR-NOTE', coverage: { source: 'native', selection: 'current', confirmed: true, token: n.token,
        topics: [{ objectiveId: 'planned', covered: true, comment: null }, { objectiveId: 'extra', covered: false, comment: 'PRIVATE-PIN-COMMENT' }] } };
    const stale = await post(baseUrl + '/api/reports', { ...body,
      delivery: { binding: 'outdated', materialIds: [`native-${jobId}-homework`] } }, cookie);
    assert.equal(stale.status, 409);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_deliveries').get().n, 0);
    const missingBinding = await post(baseUrl + '/api/reports', { ...body,
      delivery: { materialIds: [`native-${jobId}-homework`] } }, cookie);
    assert.equal(missingBinding.status, 400);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 0, 'a stale or unbound selection rolls back the report row');
    assert.equal(db.prepare(`SELECT count(*) AS n FROM plan_events WHERE type='status' AND node_id=?`).get(skill.id).n, 0,
      'and writes no plan evidence');
    const staff = await post(baseUrl + '/api/reports', { ...body, delivery: { binding: n.binding, materialIds: [`native-${jobId}-slides`] } }, cookie);
    assert.equal(staff.status, 400, 'the tutor deck is never deliverable');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 0, 'a bad selection saves nothing');
    assert.equal((await post(baseUrl + '/api/reports', { bookingId, retryDelivery: true }, cookie)).status, 409);

    const filed = await post(baseUrl + '/api/reports', { ...body,
      delivery: { binding: n.binding, homeworkToken:n.homeworkToken, materialIds: [`native-${jobId}-homework`, `native-${jobId}-games-file`] } }, cookie);
    assert.equal(filed.status, 200);
    const out = await filed.json();
    assert.equal(out.delivery.status, 'disabled');
    assert.ok(out.report);
    const row = db.prepare('SELECT * FROM lesson_deliveries WHERE booking_id=?').get(bookingId);
    assert.equal(row.status, 'disabled');
    assert.deepEqual(JSON.parse(row.materials).map(m => m.materialId), [`native-${jobId}-homework`, `native-${jobId}-games-file`]);
    assert.doesNotMatch(row.materials, /PRIVATE/);
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_games').get().n, 0, 'nothing became student-visible');
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_homework_delivery').get().n, 0);
    assert.equal(db.prepare(`SELECT status FROM plan_events WHERE type='status' AND node_id=?`).get(skill.id).status, 'needs_review');

    assert.equal((await post(baseUrl + '/api/reports', { bookingId, retryDelivery: true }, cookie)).status, 409);
    const retried = await post(baseUrl + '/api/reports', { bookingId, retryDelivery: true, revision: out.delivery.revision }, cookie);
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).delivery.status, 'disabled');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1, 'a retry never re-files');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 1);

    const after = await (await fetch(baseUrl + '/app/report/' + bookingId, { headers: { Cookie: cookie } })).text();
    assert.match(after, /הבחירה נרשמה\. המסירה ממתינה להפעלה על ידי הבעלים/);
    const portal = await (await fetch(`${baseUrl}/api/portal/${n.booked.portal.code}?kind=parent`, { headers: { Cookie: family } })).text();
    assert.doesNotMatch(portal, /PRIVATE-TUTOR-NOTE|PRIVATE-PIN-COMMENT|report-synthetic/);
  } finally { await n.cleanup(); }
});

test('with delivery enabled, a failed delivery keeps the report and offers a retry that never re-files', async () => {
  // The harness has no connected native workspace, so the live context is unavailable.
  const n = await nativeLesson({ env: { NATIVE_STUDENT_DELIVERY_ENABLED: 'true' } });
  try {
    const { baseUrl, cookie, bookingId, skill, db, jobId } = n;
    const page = await (await fetch(baseUrl + '/app/report/' + bookingId, { headers: { Cookie: cookie } })).text();
    assert.doesNotMatch(page, /ממתינה להפעלה על ידי הבעלים/);
    const filed = await post(baseUrl + '/api/reports', { bookingId, expectedFiling: 0, entries: [], coveredSkillIds: [skill.id],
      coverage: { source: 'native', selection: 'current', confirmed: true, token: n.token,
        topics: [{ objectiveId: 'planned', covered: true, comment: null }, { objectiveId: 'extra', covered: true, comment: null }] },
      delivery: { binding: n.binding, homeworkToken:n.homeworkToken, materialIds: [`native-${jobId}-homework`, `native-${jobId}-games-file`] } }, cookie);
    assert.equal(filed.status, 200);
    const out = await filed.json();
    assert.equal(out.delivery.status, 'failed');
    assert.match(out.delivery.lastError, /workspace_unavailable/);
    const dashboard = await (await fetch(baseUrl + '/app/dashboard', { headers: { Cookie: cookie } })).text();
    assert.match(dashboard, /מסירת תרגול שטרם הושלמה/);
    assert.ok(dashboard.includes('/app/report/' + bookingId));
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1, 'the report is saved');

    const after = await (await fetch(baseUrl + '/app/report/' + bookingId, { headers: { Cookie: cookie } })).text();
    assert.match(after, /המסירה לתלמיד\/ה נכשלה/);
    assert.match(after, process.env.MEABECLICK_TEST_RUNTIME === 'next' ? /<button[^>]*>לנסות שוב<\/button>/ : /ניסיון חוזר למסירה/);

    assert.equal((await post(baseUrl + '/api/reports', { bookingId, retryDelivery: true }, cookie)).status, 409);
    const retried = await post(baseUrl + '/api/reports', { bookingId, retryDelivery: true, revision: out.delivery.revision }, cookie);
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).delivery.status, 'failed');
    assert.equal(db.prepare('SELECT attempts FROM lesson_deliveries WHERE booking_id=?').get(bookingId).attempts, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 1, 'a retry never re-files');
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_games').get().n, 0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_homework_delivery').get().n, 0);
  } finally { await n.cleanup(); }
});

test('tutor practice preview reads the exact private candidate and gives no student access', async()=>{
 const n=await nativeLesson();
 try{
  const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');
  const bundle=visualDeckFixture();
  bundle.games[0].rounds[0].prompt='PRACTICE_PREVIEW_ONLY';
  const version=createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
  const release='report-'+'f'.repeat(16);
  n.db.prepare("INSERT INTO native_practice_candidates(release_id,booking_id,state,candidate) VALUES (?,?,'review',?)")
   .run(release,n.bookingId,JSON.stringify({bundle,version}));
  const ref=`${n.bookingId}~${release}~${version}`;
  const activities=`/app/native-review-activities/${ref}`;
  const url=n.baseUrl+activities+'?view=game&game='+bundle.games[0].id;
  const request=(target,cookie)=>fetch(target,{redirect:'manual',headers:cookie?{Cookie:cookie}:{}});
  const response=await request(url,n.cookie);
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/PRACTICE_PREVIEW_ONLY/);
  assert.ok(html.includes(`/api/native-activities/${ref}`),'preview answers are scoped to the replacement bundle');
  const previewCookie=response.headers.getSetCookie().find(cookie=>cookie.startsWith('mea_visual_preview=')).split(';')[0];
  const task=bundle.games[0].rounds[0];
  const answer=await post(n.baseUrl+`/api/native-activities/${ref}`,{
   version,taskId:task.id,action:'attempt',input:task.check?.kind==='region'?[-1,1]:'1',eventId:'practice-preview-attempt',
  },n.cookie+'; '+previewCookie);
  assert.equal(answer.status,200);
  assert.equal((await answer.json()).attempts,1);
  assert.equal((await request(url.replace(version,'0'.repeat(64)),n.cookie)).status,404);
  const child=await studentSession(n.baseUrl,await familySession(n.booked.portal.link),n.booked.portal.code);
  assert.notEqual((await request(url,child)).status,200);
  assert.equal(n.db.prepare('SELECT COUNT(*) AS count FROM native_games').get().count,0);
  assert.equal(n.db.prepare('SELECT COUNT(*) AS count FROM native_results').get().count,0);
 }finally{await n.cleanup();}
});
