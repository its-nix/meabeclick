import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, assertHidden, now, sample, tutorCookie } from './tutor-scope-fixture.mjs';

test('native lesson and activity routes scope the saved booking, including when the body names an assigned student', async t => {
  const f = await fixture(t);
  const path = `/api/native-lessons/${f.bBooking}`;
  const prep = { request: 'Study geometry', priorKnowledge: 'Knows basic shapes' };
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
  assert.equal((await f.request(f.owner + '; ' + cookie, 'POST', action, body)).status, 200);
});

test('two tutors sharing a learner see and change only their assigned lessons', async t => {
  const f = await fixture(t);
  const student = f.students['scope-b'];
  const extra = f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 2)")
    .run(student.id).lastInsertRowid;
  const own = f.booking(student, 2, 'needs-preparation');
  const planId = f.db.prepare("INSERT INTO plans (student_id,enrollment_id,template_id,template_version,goal,created_at) VALUES (?,?,'math-5u',1,'Private plan',?)")
    .run(student.id, extra, now).lastInsertRowid;
  const skillId = Number(f.db.prepare("INSERT INTO plan_nodes(plan_id,key,kind,title,position) VALUES (?,'private','skill','private-skill-marker',0)").run(planId).lastInsertRowid);
  // A substitute teaches this lesson despite the enrollment being assigned to tutor 2.
  f.db.prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(extra, f.bBooking);
  const mark = f.db.prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.request',?) WHERE booking_id=?");
  mark.run('own-preparation-marker', own);
  mark.run('foreign-preparation-marker', f.bBooking);
  const result = f.db.prepare(`INSERT INTO native_results (student_id, booking_id, game_id, round_id, outcome, at)
    VALUES (?, ?, ?, 'round', 'awaiting-review', ?)`);
  const ownResult = Number(result.run(student.id, own, 'own-game', now).lastInsertRowid);
  const legacyResult = Number(result.run(student.id, null, 'unlinked-game', now).lastInsertRowid);
  const results = '/api/students/scope-b/native-results';
  const prep = { studentId: student.id, preparation: { request: 'Own lesson request', priorKnowledge: 'Basic shapes' } };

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

  await assertHidden(f, 'GET', `/app/report/${f.bBooking}`, undefined, '/app/report/999999');
  const substitute = tutorCookie(3);
  const form = await f.request(substitute, 'GET', `/app/report/${f.bBooking}`);
  assert.equal(form.status, 200);
  const formHtml = await form.text();
  assert.match(formHtml, /planId:null/);
  assert.doesNotMatch(formHtml, /יצירת תכנית/);
  const report = { bookingId: f.bBooking, note: 'Private lesson', entries: [] };
  const attempt = await f.request(substitute, 'POST', '/api/reports', { ...report, entries: [{ nodeId: skillId, status: 'needs_review' }] });
  assert.equal(attempt.status, 400);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM plan_events WHERE node_id=?').get(skillId).n, 0);
  await assertHidden(f, 'POST', '/api/reports', report, '/api/reports', { ...report, bookingId: -1 });
  assert.equal((await f.request(tutorCookie(3), 'POST', '/api/reports', report)).status, 200);
  await assertHidden(f, 'POST', '/api/reports', report);
  await assertHidden(f, 'POST', '/api/reports', { bookingId: f.bBooking, retryDelivery: true });
  const path = `/api/native-lessons/${f.bBooking}`;
  await assertHidden(f, 'GET', path, undefined, '/api/native-lessons/-1');
  await assertHidden(f, 'POST', path, prep, '/api/native-lessons/-1');
  await assertHidden(f, 'GET', `/app/native-review-activities/${f.bReview}?view=homework`);
  await assertHidden(f, 'POST', `/api/native-activities/${f.bReview}`, {});
  assert.equal((await f.request(f.owner, 'GET', path)).status, 200);
  assert.equal((await f.request(f.tutor, 'POST', `/api/native-lessons/${own}`, prep)).status, 200);
  assert.equal((await f.request(f.tutor, 'GET', `/app/report/${own}`)).status, 200);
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

test('a tutor reports on a lesson booked with them even when the enrollment has no tutor on record',
  async t => {
  const f = await fixture(t);
  const student = f.students['scope-none'];
  const bookingId = f.booking(student, 2, 'needs-preparation');
  const created = await (await f.request(f.owner, 'POST', '/api/plans',
    { code: student.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'בגרות' })).json();
  const skill = created.tree[0].branches[0].skills[0];
  assert.doesNotMatch(await (await f.request(f.tutor, 'GET', `/app/report/${bookingId}`)).text(), /planId:null/);
  const filed = await f.request(f.tutor, 'POST', '/api/reports', { bookingId, entries: [{ nodeId: skill.id, status: 'guided' }] });
  assert.equal(filed.status, 200);
});
