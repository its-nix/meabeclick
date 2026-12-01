import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { seedRetired } from '../learning-archive-fixture.mjs';
import { startServer, login } from './harness.mjs';

const now = new Date().toISOString();
const recent = new Date(Date.now() - 86400000).toISOString();
const sample = JSON.parse(readFileSync(new URL('../../src/lib/server/native-learning/review-sample.json', import.meta.url)));

function tutorCookie(id, prefix = 'assigned-tutor:') {
  const payload = `${id}.${Date.now() + 60_000}`;
  const signature = createHmac('sha256', 'test-secret-not-a-real-one').update(prefix + payload).digest('base64url');
  return `maab_session=${payload}.${signature}`;
}

async function fixture(t) {
  const server = await startServer();
  t.after(server.stop);
  const db = new DatabaseSync(server.dbPath);
  t.after(() => db.close());
  const owner = await login(server.baseUrl);
  const tutor = tutorCookie(2);
  const request = (cookie, method, path, body, options = {}) => fetch(server.baseUrl + path, {
    method, redirect: 'manual',
    headers: { Cookie: cookie, Origin: server.baseUrl,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...options.init,
  });
  db.prepare("INSERT INTO teachers (id, name) VALUES (3, 'Tutor B')").run();
  db.prepare(`UPDATE teachers SET calendar_id = 'scope-calendar@example.test',
    busy_ics = (SELECT busy_ics FROM teachers WHERE id=1) WHERE id IN (2, 3)`).run();

  const students = {};
  for (const [code, teacherId, email] of [
    ['scope-a', 2, 'shared@example.test'], ['scope-b', 3, 'shared@example.test'],
    ['scope-none', null, 'unassigned@example.test'], ['scope-delete', 3, 'deletable@example.test'],
  ]) {
    const response = await request(owner, 'POST', '/api/students',
      { name: code, code, subject: 'מתמטיקה', level: 'כיתה ח', email });
    assert.equal(response.status, 200);
    students[code] = (await response.json()).student;
    db.prepare('UPDATE enrollments SET teacher_id=? WHERE student_id=?').run(teacherId, students[code].id);
  }

  const a = students['scope-a'];
  const b = students['scope-b'];
  const homework = Number(db.prepare("INSERT INTO homework (student_id, task, assigned_at) VALUES (?, 'Scope homework', ?)").run(b.id, now).lastInsertRowid);
  const payment = async student => {
    const response = await request(owner, 'POST', '/api/payments',
      { studentCode: student.code, amountAgorot: 12000, date: recent.slice(0, 10) });
    assert.equal(response.status, 200);
    const { id } = await response.json();
    db.prepare('UPDATE payments SET claimed_at=? WHERE id=?').run(now, id);
    return id;
  };
  const aCharge = await payment(a);
  const bCharge = await payment(b);
  const booking = (student, teacherId, state, authored) => {
    const enrollment = db.prepare('SELECT id, subject, level FROM enrollments WHERE student_id=?').get(student.id);
    const insert = db.prepare(`INSERT INTO bookings_v2 (student_id, enrollment_id, teacher_id, start, "end", duration, at, status)
      VALUES (?, ?, ?, ?, ?, 45, ?, 'confirmed')`);
    const id = Number(insert.run(student.id, enrollment.id, teacherId, recent, recent, now).lastInsertRowid);
    const snapshot = { bookingId: id, studentId: student.id, enrollmentId: enrollment.id, teacherId, subject: enrollment.subject, level: enrollment.level, durationMin: 45, start: recent, brief: { missing: ['topic', 'readiness'] }, authored };
    db.prepare('INSERT INTO native_lesson_jobs (booking_id, student_id, state, snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, student.id, state, JSON.stringify(snapshot), now, now);
    return id;
  };
  const ownBooking = booking(a, 2, 'needs-preparation');
  const bBooking = booking(b, 3, 'needs-preparation');
  const bReview = booking(b, 3, 'review', sample);
  const result = Number(db.prepare(`INSERT INTO native_results (student_id, booking_id, game_id, round_id, outcome, at)
    VALUES (?, ?, 'scope-game', 'scope-round', 'awaiting-review', ?)`).run(b.id, bBooking, now).lastInsertRowid);
  return { db, owner, tutor, request, students, aCharge, bCharge, homework, ownBooking, bBooking, bReview, result, booking };
}

async function assertHidden(f, method, path, body, missingPath, missingBody = body) {
  const version = f.db.prepare('PRAGMA data_version');
  const before = version.get().data_version;
  const denied = await f.request(f.tutor, method, path, body);
  assert.equal(denied.status, 404, `${method} ${path}`);
  if (missingPath) {
    const missing = await f.request(f.tutor, method, missingPath, missingBody);
    assert.equal(missing.status, 404, `${method} ${missingPath}`);
    // The rendered 404 includes a per-response CSP nonce.
    const stableBody = response => response.text().then(body => body.replaceAll(/nonce="[^"]+"/g, 'nonce=""'));
    assert.equal(await stableBody(denied), await stableBody(missing));
  }
  assert.equal(version.get().data_version, before, `${method} ${path} wrote to the database`);
}

test('rosters and dashboard queues show only assigned students to a tutor', async t => {
  const f = await fixture(t);
  assert.equal((await f.request(tutorCookie(2, 'tutor:'), 'GET', '/api/students')).status, 401, 'an owner-domain signature cannot authenticate an assigned tutor');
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

test('student URLs refuse unassigned learners before reading or writing', async t => {
  const f = await fixture(t);
  const tasks = [
    ['GET', '/api/students/:code/activity'],
    ['PATCH', '/api/students/:code', { notes: 'Scoped update' }],
    ['POST', '/api/students/:code/activity', { kind: 'homework', task: 'New task' }],
    ['PATCH', '/api/students/:code/activity', { kind: 'homework', id: f.homework, submitted: false }],
    ['POST', '/api/students/:code/link', { scope: 'student' }],
    ['GET', '/api/students/:code/native-results'],
    ['POST', '/api/students/:code/native-results', { resultId: f.result, outcome: 'correct' }],
    ['GET', '/api/portal/:code?kind=parent'],
    ['PATCH', '/api/portal/:code/homework', { id: f.homework, submitted: true }],
    ['GET', '/api/payments?student=:code'],
    ['POST', '/api/payments', { studentCode: ':code', amountAgorot: 12000, date: '2027-03-15' }],
    ['POST', '/api/students/import-local', { entries: [{ code: 'scope-a', notes: 'No partial import' }, { code: ':code', notes: 'Refused' }] }],
    ['GET', '/app/students/:code'],
    ['GET', '/app/plan/:code'],
    ['POST', '/api/plans', { code: ':code', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Practice' }],
    ['DELETE', `/api/students/:code/activity?id=${f.homework}`],
  ];
  const substitute = (value, code) => value === undefined ? undefined : JSON.parse(JSON.stringify(value).replaceAll(':code', code));
  for (const [method, route, body, target = 'scope-b'] of tasks) {
    await t.test(`${method} ${route}`, async () => {
      const path = route.replace(':code', target);
      await assertHidden(f, method, path, substitute(body, target), route.replace(':code', 'missing'), substitute(body, 'missing'));
      const allowed = await f.request(f.owner, method, path, substitute(body, target));
      assert.equal(allowed.status, 200, await allowed.text());
    });
  }
  for (const route of ['/api/students/:code/activity', '/api/portal/:code', '/app/students/:code']) {
    await assertHidden(f, 'GET', route.replace(':code', 'scope-none'), undefined, route.replace(':code', 'missing'));
    assert.equal((await f.request(f.owner, 'GET', route.replace(':code', 'scope-none'))).status, 200);
  }
});

test('only the owner can delete a student shared by two tutors', async t => {
  const f = await fixture(t);
  const student = f.students['scope-delete'];
  f.db.prepare('INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, ?, 2)').run(student.id, 'English');
  const enrollments = f.db.prepare('SELECT * FROM enrollments WHERE student_id=? ORDER BY id');
  const before = enrollments.all(student.id);
  assert.equal(before.length, 2);
  for (const code of [student.code, 'scope-a', 'scope-none', 'missing']) {
    assert.equal((await f.request(f.tutor, 'DELETE', '/api/students/' + code)).status, 403);
  }
  assert.equal((await f.request('', 'DELETE', '/api/students/' + student.code)).status, 401);
  assert.deepEqual(enrollments.all(student.id), before);
  assert.ok(f.db.prepare('SELECT id FROM accounts WHERE id=?').get(student.account_id));
  assert.equal((await f.request(f.owner, 'DELETE', '/api/students/' + student.code)).status, 200);
  assert.deepEqual(enrollments.all(student.id), []);
  assert.equal(f.db.prepare('SELECT id FROM students_v2 WHERE id=?').get(student.id), undefined);
});

test('library connection controls follow the role before and after workspace setup', async t => {
  const f = await fixture(t);
  const connectionLink = /href="\/app\/library\/connection"/;
  for (const ready of [false, true]) {
    if (ready) seedRetired(f.db);
    for (const [cookie, isOwner] of [[f.tutor, false], [f.owner, true]]) {
      const page = await f.request(cookie, 'GET', '/app/library');
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.equal(html.includes('data-native-workspace'), ready);
      assert.equal(connectionLink.test(html), isOwner);
    }
  }
  assert.equal((await f.request(tutorCookie(1, ''), 'GET', '/app/library/connection')).status, 302);
});

test('a student deletion refused by SQLite keeps the enrollment intact', async t => {
  const f = await fixture(t);
  const student = f.students['scope-delete'];
  f.db.prepare(`INSERT INTO native_results (student_id, game_id, round_id, outcome, at)
    VALUES (?, 'scope-game', 'scope-round', 'correct', ?)`).run(student.id, now);
  const version = f.db.prepare('PRAGMA data_version');
  const before = version.get().data_version;
  assert.equal((await f.request(f.owner, 'DELETE', '/api/students/scope-delete')).status, 409);
  assert.equal(version.get().data_version, before);
  assert.equal(f.db.prepare('SELECT teacher_id FROM enrollments WHERE student_id=?').get(student.id).teacher_id, 3);
});

test('tutor balances and links do not grant access to unassigned siblings', async t => {
  const f = await fixture(t);
  const own = await f.request(f.tutor, 'GET', '/api/payments?student=scope-a');
  assert.equal(own.status, 200);
  assert.equal((await own.json()).balance.owedAgorot, 12000);
  const portal = await f.request(f.tutor, 'GET', '/api/portal/scope-a?kind=parent');
  assert.equal(portal.status, 200);
  assert.equal((await portal.json()).balance.owedAgorot, 12000);
  await assertHidden(f, 'POST', '/api/students/scope-a/link', { scope: 'account' }, '/api/students/missing/link');
  assert.equal((await f.request(f.tutor, 'POST', '/api/students/scope-a/link', { scope: 'student' })).status, 200);
  assert.equal((await f.request(f.owner, 'POST', '/api/students/scope-a/link', { scope: 'account' })).status, 200);
});

test('payment batches reject any unassigned or missing charge before changing assigned charges', async t => {
  const f = await fixture(t);
  for (const [method, path] of [['DELETE', '/api/payments/claim'], ['POST', '/api/payments/mark']]) {
    const body = { ids: [f.aCharge, f.bCharge], status: 'void' };
    await assertHidden(f, method, path, body, path, { ...body, ids: [f.aCharge, -1] });
    assert.equal((await f.request(f.owner, method, path, body)).status, 200);
  }
});

test('plan events resolve the target student from the saved plan', async t => {
  const f = await fixture(t);
  const response = await f.request(f.owner, 'POST', '/api/plans',
    { code: 'scope-b', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Practice' });
  assert.equal(response.status, 200);
  const { plan } = await response.json();
  const path = `/api/plans/${plan.id}/events`;
  const body = { type: 'goal', goal: 'New next step' };
  await assertHidden(f, 'POST', path, body, '/api/plans/-1/events');
  assert.equal((await f.request(f.owner, 'POST', path, body)).status, 200);
});

test('a tutor plans only the subjects she teaches, and a foreign subject looks like an unknown one', async t => {
  const f = await fixture(t);
  const student = f.students['scope-a'];
  const english = Number(f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 3)").run(student.id).lastInsertRowid);
  const french = Number(f.db.prepare("INSERT INTO enrollments (student_id, subject) VALUES (?, 'French')").run(student.id).lastInsertRowid);
  const seedPlan = (enrollmentId, goal) => Number(f.db.prepare("INSERT INTO plans (student_id,enrollment_id,template_id,template_version,goal,created_at) VALUES (?,?,'math-5u',1,?,?)")
    .run(student.id, enrollmentId, goal, now).lastInsertRowid);
  const englishPlan = seedPlan(english, 'English-only goal');
  const frenchPlan = seedPlan(french, 'French-only goal');
  const substitute = tutorCookie(3);
  const created = await f.request(f.tutor, 'POST', '/api/plans',
    { code: 'scope-a', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Math goal' });
  assert.equal(created.status, 200);
  const math = await created.json();
  const mathPlan = math.plan.id;
  const mathSkill = math.tree[0].branches[0].skills[0];
  f.db.prepare("INSERT INTO plan_events(plan_id,node_id,type,status,at) VALUES (?,?,'status','independent',?)")
    .run(mathPlan, mathSkill.id, now);
  const progress = async cookie => (await (await f.request(cookie, 'GET', '/api/portal/scope-a')).json()).progress;
  assert.equal((await progress(f.tutor)).kind, 'skills');
  assert.notEqual((await progress(substitute)).kind, 'skills');

  const create = (cookie, subject) => f.request(cookie, 'POST', '/api/plans',
    { code: 'scope-a', subject, templateId: 'math-5u', goal: 'Second goal' });
  const unknown = await create(f.tutor, 'Chemistry');
  assert.equal(unknown.status, 400);
  const unknownBody = await unknown.text();
  for (const subject of ['English', 'French']) {
    const foreign = await create(f.tutor, subject);
    assert.equal(foreign.status, 400, subject);
    assert.equal(await foreign.text(), unknownBody, `${subject} must look like an unknown subject`);
  }
  assert.equal((await create(substitute, 'מתמטיקה')).status, 400, 'a substitute cannot plan math she does not teach');

  const stable = text => text.replaceAll(/nonce="[^"]+"/g, 'nonce=""');
  const page = async (cookie, query) => stable(await (await f.request(cookie, 'GET', `/app/plan/scope-a${query}`)).text());
  const foreignPage = await page(f.tutor, '?subject=English');
  assert.equal(foreignPage, await page(f.tutor, '?subject=Chemistry'));
  assert.match(foreignPage, /Math goal/, 'the default subject is her own');
  assert.doesNotMatch(foreignPage, /English|French/);
  const substitutePage = await page(substitute, '');
  assert.match(substitutePage, /English-only goal/, 'her default is the English plan she teaches');
  assert.doesNotMatch(substitutePage, /Math goal|French/);
  assert.equal(await page(substitute, `?subject=${encodeURIComponent('מתמטיקה')}`), await page(substitute, '?subject=Chemistry'));
  assert.match(await page(f.owner, '?subject=French'), /French-only goal/, 'the owner sees every subject');

  const body = { type: 'goal', goal: 'Changed' };
  const events = planId => `/api/plans/${planId}/events`;
  await assertHidden(f, 'POST', events(englishPlan), body, events(999999));
  await assertHidden(f, 'POST', events(frenchPlan), body, events(999999));
  assert.equal((await f.request(substitute, 'POST', events(mathPlan), body)).status, 404);
  assert.equal((await f.request(substitute, 'POST', events(frenchPlan), body)).status, 404);
  assert.equal((await f.request(substitute, 'POST', events(englishPlan), body)).status, 200);
  assert.equal((await f.request(f.tutor, 'POST', events(mathPlan), body)).status, 200);
  for (const planId of [mathPlan, englishPlan, frenchPlan]) {
    assert.equal((await f.request(f.owner, 'POST', events(planId), body)).status, 200);
  }

  const none = { code: 'scope-none', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Owner only' };
  await assertHidden(f, 'POST', '/api/plans', none);
  assert.equal((await f.request(f.owner, 'POST', '/api/plans', none)).status, 200);
});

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

test('booking for a family checks the student before enrollment, reservations or payment', async t => {
  const f = await fixture(t);
  const body = { name: 'scope-b', email: 'shared@example.test', level: 'כיתה ח', phone: '0501234567',
    start: '2027-03-15T10:00:00+02:00', end: '2027-03-15T10:45:00+02:00', durationMin: 45 };
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, name: 'missing' });
  assert.equal((await f.request(f.owner, 'POST', '/api/book', body)).status, 200);
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, email: 'unknown@example.test' });
  const own = { ...body, name: 'scope-a' };
  assert.equal((await f.request(f.tutor, 'POST', '/api/book', own)).status, 200);
  const booked = f.db.prepare('SELECT teacher_id FROM bookings_v2 WHERE student_id=? ORDER BY id DESC LIMIT 1').get(f.students['scope-a'].id);
  assert.equal(booked.teacher_id, 2);
});

test('a tutor can create a student whose enrollment is assigned to them', async t => {
  const f = await fixture(t);
  for (const code of ['scope-b', 'unused-code']) {
    const response = await f.request(f.tutor, 'POST', '/api/students', { name: 'New learner', code, subject: 'מתמטיקה' });
    assert.equal(response.status, 200);
    const { student } = await response.json();
    assert.notEqual(student.code, code);
    assert.equal(f.db.prepare('SELECT teacher_id FROM enrollments WHERE student_id=?').get(student.id).teacher_id, 2);
  }
  const body = { name: 'Sibling', subject: 'English', email: 'shared@example.test' };
  f.db.prepare("INSERT INTO accounts (name, credential, email, created_at) VALUES ('Empty', 'empty', 'empty@example.test', ?)").run(now);
  for (const email of ['shared@example.test', 'empty@example.test']) {
    await assertHidden(f, 'POST', '/api/students', { ...body, email }, '/api/students', { ...body, email: 'unknown@example.test' });
  }
  f.db.prepare('UPDATE enrollments SET teacher_id=2 WHERE student_id=?').run(f.students['scope-b'].id);
  const sibling = await f.request(f.tutor, 'POST', '/api/students', body);
  assert.equal(sibling.status, 200);
  assert.equal((await sibling.json()).student.account_id, f.students['scope-a'].account_id);
});

test('business-wide endpoints and connection actions require an owner', async t => {
  const f = await fixture(t);
  const routes = [
    ['GET', '/api/payments/all'], ['PATCH', '/api/enrollments/1', { teacherId: 3 }],
    ['PATCH', '/api/teachers/3', { email: 'other@gmail.com' }], ['POST', '/api/teachers/3/setup-link'],
    ['GET', '/app/metrics'], ['GET', '/app/marketing'], ['GET', '/api/central-drive'],
    ['POST', '/api/central-drive', { action: 'pause' }], ['GET', '/api/learning-feedback'],
    ['POST', '/api/learning-feedback', {}], ['POST', '/api/learning-pilot', {}],
    ['GET', '/api/calendar-failures'], ['POST', '/api/calendar-failures/1/resolve'],
    ['GET', '/app/native-review-activities'],
  ];
  for (const [method, path, body] of routes) {
    await t.test(`${method} ${path}`, async () => {
      const before = f.db.prepare('PRAGMA data_version').get().data_version;
      assert.equal((await f.request(f.tutor, method, path, body)).status, 403);
      assert.equal(f.db.prepare('PRAGMA data_version').get().data_version, before);
    });
  }
  for (const action of ['connect', 'verify']) {
    const response = await f.request(f.tutor, 'POST', '/app/library/connection?/' + action, undefined,
      { init: { body: new URLSearchParams() } });
    assert.equal(response.status, 403);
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
