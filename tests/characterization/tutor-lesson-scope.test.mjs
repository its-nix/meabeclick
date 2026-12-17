import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, assertHidden, now, sample, tutorCookie } from './tutor-scope-fixture.mjs';

async function renderedDashboard(f, cookie) {
  const page = await f.request(cookie, 'GET', '/app/dashboard');
  assert.equal(page.status, 200);
  const html = await page.text();
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    assert.match(html, /<script\b[^>]*\bsrc="\/_next\/static\//, 'Next serves the dashboard document');
  }
  return html.replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
}

test('only the owner and assigned tutor see current generation rejections in preparation failures', async t => {
  const f = await fixture(t);
  const rejections = [{
    attempt: 1, phase: 'initial', model: 'gpt-5.6-terra', cliVersion: 'codex-cli 0.149.0', elapsedMs: 732,
    diagnostic: { kind: 'lesson_contract', violations: [{
      rule: 'slide_formula', path: 'slides[3].blocks[1].text', reason: 'KaTeX ParseError: unsupported Unicode character',
    }] },
  }];
  const save = f.db.prepare("UPDATE native_lesson_jobs SET state='failed', error_code='bad-output', attempts=2, snapshot=json_set(snapshot,'$.authoringDiagnostics',json(?)) WHERE booking_id=?");
  save.run(JSON.stringify({ version: 1, jobAttempt: 2, rejections }), f.bBooking);
  const assigned = tutorCookie(3);
  for (const cookie of [f.owner, assigned]) {
    const response = await f.request(cookie, 'GET', '/api/frontend/dashboard');
    assert.equal(response.status, 200);
    const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
    assert.deepEqual(card.authoringRejections, rejections);
    const html = await renderedDashboard(f, cookie);
    assert.match(html, /השיעור שנוצר לא עבר את הבדיקות האוטומטיות/);
    assert.match(html, /בדקו את פרטי הניסיונות או הכינו את השיעור ידנית/);
    assert.match(html, /פרטי ניסיונות היצירה שנדחו/);
    assert.match(html, /<code[^>]*>slides\[3\]\.blocks\[1\]\.text<\/code>/);
  }
  const unassigned = await f.request(f.tutor, 'GET', '/api/frontend/dashboard');
  assert.equal(unassigned.status, 200);
  assert.doesNotMatch(await unassigned.text(), /slide_formula|codex-cli 0\.149\.0/);

  const invalidRejections = [
    { ...rejections[0], attempt: 0 },
    { ...rejections[0], phase: 'unknown' },
    { ...rejections[0], model: { value: 'bad metadata' } },
    { ...rejections[0], model: 'x'.repeat(121) },
    { ...rejections[0], cliVersion: 'x'.repeat(65) },
    { ...rejections[0], elapsedMs: -1 },
    { ...rejections[0], diagnostic: { kind: 'invalid_json', path: {}, reason: 'Invalid JSON' } },
  ];
  for (const record of [
    { version: 1, jobAttempt: 1, rejections },
    { jobAttempt: 2, rejections: [{ attempt: 1, diagnostic: { kind: 'invalid_json' } }] },
    { version: 1, jobAttempt: 2, rejections: null },
    { version: 1, jobAttempt: 2, rejections: [null, { ...rejections[0], diagnostic: { kind: 'lesson_contract' } }] },
    ...invalidRejections.map(rejection => ({ version: 1, jobAttempt: 2, rejections: [rejection] })),
  ]) {
    save.run(JSON.stringify(record), f.bBooking);
    const response = await f.request(assigned, 'GET', '/api/frontend/dashboard');
    assert.equal(response.status, 200);
    const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
    assert.deepEqual(card.authoringRejections, []);
  }
  const violations = Array.from({ length: 21 }, (_, index) => ({
    ...rejections[0].diagnostic.violations[0], path: `slides[${index}].blocks[0].text`,
  }));
  const oversized = { ...rejections[0], diagnostic: { kind: 'lesson_contract', violations } };
  save.run(JSON.stringify({ version: 1, jobAttempt: 2, rejections: [oversized] }), f.bBooking);
  const response = await f.request(assigned, 'GET', '/api/frontend/dashboard');
  assert.equal(response.status, 200);
  const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
  assert.deepEqual(card.authoringRejections[0].diagnostic.violations, violations.slice(0, 20));
});

test('native lesson and activity routes scope the saved booking, including when the body names an assigned student', async t => {
  const f = await fixture(t);
  const path = `/api/native-lessons/${f.bBooking}`;
  const prep = { request: 'geometry', priorKnowledge: 'unknown' };
  await assertHidden(f, 'GET', path, undefined, '/api/native-lessons/-1');
  await assertHidden(f, 'POST', path, {}, '/api/native-lessons/-1');
  await assertHidden(f, 'POST', path, { studentId: f.students['scope-a'].id, preparation: prep }, '/api/native-lessons/-1');
  assert.equal((await f.request(f.owner, 'GET', path)).status, 200);
  assert.equal((await f.request(f.owner, 'POST', path, { studentId: f.students['scope-b'].id, preparation: prep })).status, 200);
  const review = `/app/native-review-activities/${f.bReview}?view=homework`;
  await assertHidden(f, 'GET', review, undefined, '/app/native-review-activities/-1?view=homework');
  const preview = await f.request(f.owner, 'GET', review);
  assert.equal(preview.status, 200);
  const cookie = preview.headers.getSetCookie().find(c => c.startsWith('mea_visual_preview=')).split(';')[0];
  const action = `/api/native-activities/${f.bReview}`;
  const task = sample.bundle.homework[0];
  const body = { version: sample.version, taskId: task.id, action: 'attempt', input: '1', eventId: 'scope-test-event' };
  await assertHidden(f, 'POST', action, body, '/api/native-activities/-1');
  const tutorB = tutorCookie(3);
  for (const [method, url] of [['GET','/app/native-review-activities/sample?view=homework'], ['POST','/api/native-activities/sample']]) {
    assert.equal((await f.request(tutorB, method, url, method === 'POST' ? body : undefined)).status, 403);
  }
  assert.equal((await f.request(f.owner, 'GET', '/app/native-review-activities/sample?view=homework')).status, 200);
  const assignedPreview = await f.request(tutorB, 'GET', review);
  assert.equal(assignedPreview.status, 200);
  const assignedCookie = assignedPreview.headers.getSetCookie().find(c => c.startsWith('mea_visual_preview=')).split(';')[0];
  assert.equal((await f.request(tutorB + '; ' + assignedCookie, 'POST', action, body)).status, 200);
  assert.equal((await f.request(f.owner + '; ' + cookie, 'POST', action, body)).status, 200);
});

test('preparation cards explain automatic output failures and the tutor input needed after a pause', async t => {
  const f = await fixture(t, { env: { NATIVE_LESSON_AUTHORING_ENABLED: 'true' } });
  const update = f.db.prepare('UPDATE native_lesson_jobs SET state=?, error_code=?, reason=? WHERE booking_id=?');
  const cases = [
    ['failed', 'bad-output', null, /השיעור שנוצר לא עבר את הבדיקות האוטומטיות/],
    ['failed', 'native_review_blocked', null, /ההכנה לא עמדה בדרישות הבדיקה האוטומטית/],
    ['failed', 'native_review_input', null, /השיעור שנוצר נעצר בבדיקה אוטומטית ולא הגיע לבודק/],
    ['failed', 'native_authoring_invalid', null, /ההכנה לא הושלמה/],
    ['failed', 'disconnected', null, /אין חיבור שמור ל-Google/],
    ['failed', 'api_setup', null, /ממשקי Google הנדרשים עדיין לא הופעלו/],
    ['failed', 'authorization', null, /Google דחה את ההרשאה השמורה.*חברו מחדש את Google בעמוד החיבור, ואז בקשו טיוטה לשיעור/],
    ['needs-preparation', null, 'missing_brief', /הפרטים שנשמרו אינם מספיקים/, { readiness: 'unknown' }, true],
    ['needs-preparation', null, 'missing_brief', /לא ניתן להכין את השיעור אוטומטית לפי פרטי ההכנה שנשמרו/,
      { readiness: 'tutor-reported', request: 'הכנה כללית למבחן', priorKnowledge: 'טרם נבדק' }, true],
    ['needs-preparation', null, 'missing_brief', /חסרים מטרת השיעור או הידע הקודם/,
      { readiness: 'unknown', subject: null, missing: ['subject'] }],
  ];
  for (const [state, code, reason, expected, brief, needsGoal] of cases) {
    update.run(state, code, reason, f.bBooking);
    if (brief) f.db.prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief',json(?)) WHERE booking_id=?")
      .run(JSON.stringify({ subject: 'מתמטיקה', level: 'כיתה ח', durationMin: 45, missing: [], ...brief }), f.bBooking);
    const response = await f.request(tutorCookie(3), 'GET', '/api/frontend/dashboard');
    assert.equal(response.status, 200);
    const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
    const message = `${card.error ?? card.reason} ${card.nextStep}`;
    assert.match(message, expected);
    assert.doesNotMatch(message, /הבודק העצמאי|הבדיקה העצמאית/);
    if (!['disconnected', 'api_setup', 'authorization'].includes(code)) assert.doesNotMatch(message, /Google/);
    if (needsGoal) assert.match(card.nextStep, /מטרת שיעור ממוקדת.*מה התלמיד\/ה כבר יודע\/ת/);
    else if (reason) assert.equal(card.nextStep, 'השלימו את הפרטים בכרטיס השיעור והכנה תתחיל מחדש.');
    const rendered = await renderedDashboard(f, tutorCookie(3));
    assert.match(rendered, expected);
    if (needsGoal) assert.match(rendered, /מטרת שיעור ממוקדת.*מה התלמיד\/ה כבר יודע\/ת/);
    else if (reason) assert.ok(rendered.includes(card.nextStep));
  }
});

test('an expired Google grant tells the tutor to reconnect, then resume a saved draft or prepare manually', async t => {
  for (const enabled of ['true', 'false']) {
    const f = await fixture(t, { env: { NATIVE_LESSON_AUTHORING_ENABLED: enabled } });
    f.db.prepare("UPDATE native_lesson_jobs SET state='failed', error_code='authorization', reason=NULL, retry_at=NULL, snapshot=json_set(snapshot,'$.brief',json(?),'$.authored',json(?)) WHERE booking_id=?")
      .run(JSON.stringify({ subject: 'מתמטיקה', level: 'כיתה ח', durationMin: 45, missing: [], readiness: 'tutor-reported', request: 'משוואות ממעלה ראשונה', priorKnowledge: 'מתקשה בפתיחת סוגריים' }),
        JSON.stringify({ version: 'a'.repeat(64) }), f.bBooking);
    const response = await f.request(tutorCookie(3), 'GET', '/api/frontend/dashboard');
    assert.equal(response.status, 200);
    const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
    assert.match(card.error, /Google דחה את ההרשאה השמורה/);
    assert.equal(card.nextStep, enabled === 'true'
      ? 'חברו מחדש את Google בעמוד החיבור, ואז נסו שוב מהמצב שנשמר.'
      : 'חברו מחדש את Google בעמוד החיבור, או הכינו את השיעור ידנית.');
  }
});

test('failed preparations and a missing record tell the tutor what happened', async t => {
  const f = await fixture(t, { env: { NATIVE_LESSON_AUTHORING_ENABLED: 'true' } });
  const overflow = 'בדיקת התצוגה לא עברה. הטיוטה נשמרה לבדיקה ונשארה פרטית.';
  const offline = 'מנוע היצירה לא מחובר או לא זמין. בדקו את החיבור בשרת.';
  const finding = {
    target: 'lesson',
    issue: 'בדיקת תצוגת התלמיד לא עברה: יש תוכן שאי אפשר להציג כראוי.',
    requestedChange: 'בדקו את פריסת השאלה או המשחק לפני שממשיכים בהכנה.',
  };
  for (const [code, expected, findings] of [
    ['engine-quota', 'נגמרה המכסה של מנוע היצירה. הטיוטה נשארה פרטית.', []],
    ['native_player_overflow', overflow, [finding]],
    ['native_text_overflow', overflow, [finding]],
    ['native_review_repair_limit', 'הבדיקה העצמאית ביקשה תיקונים או לא הושלמה. הטיוטה נשארה פרטית.', []],
    ['engine-auth', offline, []],
    ['engine-missing', offline, []],
  ]) {
    f.db.prepare("UPDATE native_lesson_jobs SET state='failed', error_code=?, reason=NULL WHERE booking_id=?").run(code, f.bBooking);
    const response = await f.request(tutorCookie(3), 'GET', '/api/frontend/dashboard');
    assert.equal(response.status, 200);
    const card = (await response.json()).nativePreparations.find(p => p.bookingId === f.bBooking);
    assert.equal(card.error, expected, code);
    assert.deepEqual(card.validationFindings, findings, code);
  }
  const missing = await f.request(tutorCookie(3), 'GET', '/api/frontend/dashboard?student=unknown-code');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).message, 'לא מצאנו את התיק הזה');
});

test('the assigned tutor can restart a lease-exhausted authored lesson without changing its draft', async t => {
  const f = await fixture(t);
  const bookingId = f.bBooking;
  const studentId = f.students['scope-b'].id;
  const path = `/api/native-lessons/${bookingId}`;
  const request = { studentId, retryPreparation: true };
  const bundle = { pendingPublication: { receipt: { slides: { id: 'synthetic-slide' } } } };
  const start = '2098-01-01T10:00:00.000Z';
  f.db.prepare('UPDATE bookings_v2 SET start=?, "end"=? WHERE id=?').run(start,'2098-01-01T10:45:00.000Z',bookingId);
  f.db.prepare(`UPDATE native_lesson_jobs
    SET state='failed',error_code='native_lease_expired',attempts=3,lease_expiries=3,bundle=?,
    snapshot=json_set(json_remove(snapshot,'$.brief.request','$.brief.priorKnowledge'),
      '$.brief.readiness','unknown','$.brief.subject','מתמטיקה','$.brief.level','כיתה ח',
      '$.brief.durationMin',45,'$.authored',json(?),'$.start',?)
    WHERE booking_id=?`).run(JSON.stringify(bundle),JSON.stringify({version:'synthetic-version'}),start,bookingId);
  const before = JSON.parse(f.db.prepare('SELECT snapshot FROM native_lesson_jobs WHERE booking_id=?').get(bookingId).snapshot);
  await assertHidden(f, 'POST', path, request, '/api/native-lessons/-1');
  const tutor = tutorCookie(3);
  assert.equal((await f.request(tutor, 'POST', path, {...request,studentId:f.students['scope-a'].id})).status, 409);
  assert.equal((await f.request(tutor, 'POST', path, request)).status, 409,'a missing brief needs input');
  const dashboard = await f.request(tutor, 'GET', '/api/frontend/dashboard');
  assert.equal(dashboard.status, 200);
  const card = (await dashboard.json()).nativePreparations.find(preparation => preparation.bookingId === bookingId);
  assert.equal(card.canRetry, false);
  assert.equal(card.canBind, false, 'a saved authored draft cannot replace its brief');
  assert.match(card.nextStep, /הכינו את השיעור ידנית/);
  assert.doesNotMatch(card.nextStep, /לנסות שוב/);
  f.db.prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.bookingRequest',json(?)) WHERE booking_id=?`)
    .run(JSON.stringify({text:'לתרגל משוואות',source:'family-request'}),bookingId);
  before.brief.bookingRequest={text:'לתרגל משוואות',source:'family-request'};
  const response = await f.request(tutor, 'POST', path, request);
  assert.equal(response.status, 200);
  const {job} = await response.json();
  assert.equal(job.state, 'queued');
  assert.equal(job.attempts, 3);
  assert.deepEqual(job.snapshot, before);
  assert.deepEqual(job.bundle, bundle);
  assert.equal(f.db.prepare('SELECT lease_expiries FROM native_lesson_jobs WHERE booking_id=?').get(bookingId).lease_expiries, 0);
  assert.equal((await f.request(tutor, 'POST', path, request)).status, 409);

  f.db.prepare("UPDATE native_lesson_jobs SET state='failed',error_code='native_review_repair_limit',retry_at=NULL WHERE booking_id=?").run(bookingId);
  assert.equal((await f.request(tutor, 'POST', path, request)).status, 409);
  f.db.prepare(`UPDATE native_lesson_jobs SET state='failed',error_code='native_preparation_failed',
    retry_at='2099-01-01T00:00:00.000Z',retry_failures=3 WHERE booking_id=?`).run(bookingId);
  assert.equal((await f.request(tutor, 'POST', path, request)).status, 409);
  f.db.prepare('UPDATE native_lesson_jobs SET retry_at=NULL WHERE booking_id=?').run(bookingId);
  const retry = await f.request(tutor, 'POST', path, request);
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json()).job.snapshot, before);
  assert.equal(f.db.prepare('SELECT retry_failures FROM native_lesson_jobs WHERE booking_id=?').get(bookingId).retry_failures, 0);
});

test('two tutors sharing a learner see and change only their assigned lessons', async t => {
  const f = await fixture(t);
  const student = f.students['scope-b'];
  f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 2)")
    .run(student.id).lastInsertRowid;
  const own = f.booking(student, 2, 'needs-preparation');
  const mark = f.db.prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.request',?) WHERE booking_id=?");
  mark.run('own-preparation-marker', own);
  mark.run('foreign-preparation-marker', f.bBooking);
  const result = f.db.prepare(`INSERT INTO native_results (student_id, booking_id, game_id, round_id, outcome, at)
    VALUES (?, ?, ?, 'round', 'awaiting-review', ?)`);
  const ownResult = Number(result.run(student.id, own, 'own-game', now).lastInsertRowid);
  const legacyResult = Number(result.run(student.id, null, 'unlinked-game', now).lastInsertRowid);
  const results = '/api/students/scope-b/native-results';
  const prep = { studentId: student.id, preparation: { request: 'משוואות ממעלה ראשונה', priorKnowledge: 'לא נבדק' } };

  for (const path of ['/app/dashboard', '/app/students/scope-b']) {
    const response = await f.request(f.tutor, 'GET', path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes('own-preparation-marker'));
    assert.ok(!html.includes('foreign-preparation-marker'));
    assert.ok(html.includes(`/app/report/${own}`));
    assert.ok(!html.includes(`/app/report/${f.bBooking}`));
    if (path.endsWith('scope-b')) {
      assert.ok(html.includes('own-game'));
      assert.doesNotMatch(html, /scope-game|unlinked-game/);
    }
  }

  const games = async cookie => (await (await f.request(cookie, 'GET', results)).json()).games.map(g => g.gameId).sort();
  assert.deepEqual(await games(f.tutor), ['own-game']);
  assert.deepEqual(await games(f.owner), ['own-game', 'scope-game', 'unlinked-game']);
  for (const resultId of [f.result, legacyResult]) {
    await assertHidden(f, 'POST', results, { resultId, outcome: 'correct' }, results, { resultId: -1, outcome: 'correct' });
  }
  assert.equal((await f.request(f.tutor, 'POST', results, { resultId: ownResult, outcome: 'correct' })).status, 200);
  assert.equal((await f.request(f.owner, 'POST', results, { resultId: legacyResult, outcome: 'correct' })).status, 200);

  const path = `/api/native-lessons/${f.bBooking}`;
  await assertHidden(f, 'GET', path, undefined, '/api/native-lessons/-1');
  await assertHidden(f, 'POST', path, prep, '/api/native-lessons/-1');
  await assertHidden(f, 'GET', `/app/native-review-activities/${f.bReview}?view=homework`);
  await assertHidden(f, 'POST', `/api/native-activities/${f.bReview}`, {});
  assert.equal((await f.request(f.owner, 'GET', path)).status, 200);
  const ownPath = `/api/native-lessons/${own}`;
  const job = () => f.db.prepare('SELECT state, snapshot FROM native_lesson_jobs WHERE booking_id=?').get(own);
  // An empty draft marker is not a generated draft, so its answers are still checked.
  f.db.prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json('null')) WHERE booking_id=?").run(own);
  const untouched = job();
  // An answer the lesson writer would refuse is refused here, naming that answer, and nothing is saved.
  for (const [request, priorKnowledge, named, other, example] of [
    ['משוואות דיפרנציאליות', 'לא נבדק', 'מטרת השיעור', 'הידע הקודם', prep.preparation.request],
    ['משוואות ממעלה ראשונה', 'הכל ברור', 'הידע הקודם', 'מטרת השיעור', prep.preparation.priorKnowledge],
  ]) {
    const refused = await f.request(f.tutor, 'POST', ownPath, { ...prep, preparation: { request, priorKnowledge } });
    assert.equal(refused.status, 422);
    const { error } = await refused.json();
    // It suggests the wording that is submitted, and accepted, below.
    assert.ok(error.includes(named) && !error.includes(other) && error.includes(example), error);
    assert.deepEqual(job(), untouched);
  }
  // Padding is trimmed before the check, as it is before saving.
  const padded = { ...prep.preparation, request: prep.preparation.request.padStart(1501) };
  assert.equal((await f.request(f.tutor, 'POST', ownPath, { ...prep, preparation: padded })).status, 200);
  assert.equal((await f.request(f.tutor, 'GET', `/app/report/${own}`)).status, 200);
});

test('a generated draft and a retry are not asked for new answers', async t => {
  const legacy = { request: 'Own lesson request', priorKnowledge: 'Basic shapes' };
  for (const { saved, error, body } of [
    // A generated draft is locked to its saved wording, even wording a new request could not use.
    { saved: { brief: legacy, authored: { version: 'synthetic-version' } }, error: null, body: { preparation: legacy } },
    { saved: { brief: { request: 'משוואות ממעלה ראשונה', priorKnowledge: 'לא נבדק' } }, error: 'native_lease_expired', body: { retryPreparation: true } },
  ]) {
    const f = await fixture(t);
    const row = f.db.prepare('SELECT snapshot FROM native_lesson_jobs WHERE booking_id=?').get(f.bBooking);
    const { authored: _, ...snapshot } = JSON.parse(row.snapshot);
    const brief = { ...snapshot.brief, subject: 'מתמטיקה', level: 'כיתה ח', durationMin: 45, readiness: 'tutor-reported', missing: [], ...saved.brief };
    f.db.prepare("UPDATE native_lesson_jobs SET state='failed',error_code=?,retry_at=NULL,lease_until=NULL,snapshot=? WHERE booking_id=?")
      .run(error, JSON.stringify({ ...snapshot, ...saved, brief }), f.bBooking);
    const response = await f.request(f.owner, 'POST', `/api/native-lessons/${f.bBooking}`, { studentId: f.students['scope-b'].id, ...body });
    assert.equal(response.status, 200, JSON.stringify(body));
  }
});

test('a legacy booking can use only its linked enrollment for the same learner', async t => {
  const f = await fixture(t);
  const path = `/api/native-lessons/${f.ownBooking}`;
  f.db.prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.ownBooking);
  assert.equal((await f.request(f.tutor, 'GET', path)).status, 200);
  const alien = f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 2)")
    .run(f.students['scope-b'].id).lastInsertRowid;
  for (const enrollmentId of [alien, null]) {
    f.db.prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(enrollmentId, f.ownBooking);
    await assertHidden(f, 'GET', path, undefined, '/api/native-lessons/-1');
    await assertHidden(f, 'GET', `/app/report/${f.ownBooking}`);
    assert.equal((await f.request(f.owner, 'GET', path)).status, 200);
    assert.equal((await f.request(f.owner, 'GET', `/app/report/${f.ownBooking}`)).status, 200);
  }
});


test('rosters and dashboard queues show only assigned students to a tutor', async t => {
  const f = await fixture(t);
  const ownerCodes = Object.keys(f.students).sort();
  for (const route of ['/api/students', '/api/portal-students']) {
    for (const [cookie, codes] of [[f.tutor, ['scope-a']], [f.owner, ownerCodes]]) {
      const response = await f.request(cookie, 'GET', route);
      assert.equal(response.status, 200);
      assert.deepEqual((await response.json()).students.map(s => s.code).sort(), codes);
    }
  }
  const dashboard = await f.request(f.tutor, 'GET', '/app/dashboard');
  assert.equal(dashboard.status, 200);
  const html = await dashboard.text();
  assert.match(html, /scope-a/);
  assert.doesNotMatch(html, /scope-b|scope-none|scope-delete/);
  assert.ok(html.includes(`/app/report/${f.ownBooking}`));
  assert.ok(!html.includes(`/app/report/${f.bBooking}`));
  assert.doesNotMatch(html, /מעקב תשלומים|הגדרות הזמנה|שליחת קישור הגדרה/);
  assert.equal((await f.request(f.owner, 'GET', '/app/dashboard')).status, 200);
});

test('workspace marks a skill changed since the viewing tutor’s last lesson', async t => {
  const f = await fixture(t);
  const student = f.students['scope-a'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(student.id);
  const { plan, tree } = await (await f.request(f.tutor, 'POST', '/api/plans', {
    code: student.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Practice',
  })).json();
  const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString();
  f.db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?').run(daysAgo(3), f.ownBooking);
  f.booking(student, 3, 'needs-preparation');
  const id = tree[0].branches[0].skills[0].id;
  f.db.prepare("INSERT INTO plan_events(plan_id,node_id,type,status,at) VALUES (?,?,'status','guided',?)")
    .run(plan.id, id, daysAgo(2));
  for (const [cookie, changed] of [[f.tutor,true],[f.owner,false]]) {
    const next = process.env.MEABECLICK_TEST_RUNTIME === 'next';
    const res = await f.request(cookie, 'GET', next
      ? `/api/frontend/dashboard?student=${student.code}` : '/app/dashboard/__data.json');
    assert.equal(res.status, 200);
    const data = await res.json();
    let preview = data.detail?.plan;
    if (!next) {
      const { unflatten } = await import('devalue');
      const nodes = data.nodes.filter(node => node?.data).map(node => unflatten(node.data));
      preview = nodes.find(node => node.learningPlans).learningPlans[student.code];
    }
    assert.ok(preview);
    const skill = preview.topics.flatMap(t => t.branches.flatMap(b => b.skills)).find(s => s.id === id);
    assert.equal(skill.changed, changed);
  }
});

test('a booking cannot serve or edit a job linked to another learner', async t => {
  const f = await fixture(t);
  const foreign = f.students['scope-b'].id;
  f.db.prepare('UPDATE native_lesson_jobs SET student_id=? WHERE booking_id=?').run(foreign,f.ownBooking);
  const url = '/api/native-lessons/' + f.ownBooking;
  await assertHidden(f,'GET',url,undefined,'/api/native-lessons/-1');
  await assertHidden(f,'POST',url,{studentId:foreign,preparation:{request:'Synthetic',priorKnowledge:'Synthetic'}},'/api/native-lessons/-1');
});

test('shared learner activity follows homework authors and assigned bookings', async t => {
  const f = await fixture(t);
  const student = f.students['scope-b'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?, 'English', 2)").run(student.id);
  const bookings = [f.booking(student, 2, 'needs-preparation'), f.bBooking];
  const insert = f.db.prepare("INSERT INTO lessons(slug,student,at,lesson_at,status) VALUES (?,?,?,?,'ready')");
  const path = '/api/students/scope-b/activity';
  const teachers = [f.tutor, tutorCookie(3)];
  const ids = [];
  const dates = ['2090-04-12','2090-04-13'];
  for (const [i, id] of bookings.entries()) {
    const start = dates[i] + 'T10:00:00Z';
    f.db.prepare('UPDATE bookings_v2 SET start=?, "end"=? WHERE id=?').run(start, dates[i]+'T10:45:00Z', id);
    insert.run('assigned-'+i, student.name, now, start);
    f.db.prepare('INSERT INTO learning_assignments(lesson_slug,student_id,booking_id) VALUES (?,?,?)')
      .run('assigned-'+i, student.id, id);
    insert.run('unlinked-'+i, 'Another learner', now, start);
    const created = await f.request(teachers[i], 'POST', path, {kind:'homework', task:'task-'+i});
    assert.equal(created.status, 200);
    ids.push((await created.json()).homework[0].id);
  }
  // Another learner has a booking simultaneous with the first assigned lesson.
  f.db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?').run(dates[0]+'T10:00:00Z', f.ownBooking);
  for (const [i, cookie] of teachers.entries()) {
    const response = await f.request(cookie, 'GET', path);
    assert.equal(response.status, 200);
    const view = await response.json();
    assert.equal(view.nextLesson.date, dates[i]);
    assert.deepEqual(view.lessons.map(l=>l.slug), ['assigned-'+i]);
    assert.deepEqual(view.homework.map(h=>h.id), [ids[i]]);
    const grade = id => f.request(cookie, 'PATCH', path, {kind:'homework', id, grade:'ok'});
    assert.equal((await grade(ids[1-i])).status, 404);
    assert.equal((await f.request(cookie, 'DELETE', path+'?id='+ids[1-i])).status, 404);
    const graded = await grade(ids[i]);
    assert.equal((await graded.json()).homework[0].grade, 'ok');
  }
  for (const [i, cookie] of teachers.entries()) {
    const deleted = await f.request(cookie, 'DELETE', path+'?id='+ids[i]);
    assert.deepEqual((await deleted.json()).homework, []);
  }
});

test('an owner can review unlinked results but cannot read or grade a broken learner/booking link', async t => {
  const f = await fixture(t), path = '/api/students/scope-b/native-results';
  f.db.prepare('UPDATE native_results SET booking_id=? WHERE id=?').run(f.ownBooking,f.result);
  const get = async () => {
    const res = await f.request(f.owner,'GET',path);
    assert.equal(res.status,200);
    return (await res.json()).games.map(game => game.gameId);
  };
  assert.deepEqual(await get(),[]);
  const grade = () => f.request(f.owner,'POST',path,{resultId:f.result,outcome:'correct'});
  assert.equal((await grade()).status,404);
  assert.equal(f.db.prepare('SELECT outcome FROM native_results WHERE id=?').get(f.result).outcome,'awaiting-review');
  f.db.prepare('UPDATE native_results SET booking_id=NULL WHERE id=?').run(f.result);
  assert.deepEqual(await get(),['scope-game']);
  assert.equal((await grade()).status,200);
});
