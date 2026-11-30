import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedRetired } from '../learning-archive-fixture.mjs';
import { fixture, assertHidden, now, tutorCookie } from './tutor-scope-fixture.mjs';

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

test('booking for a family checks the student before enrollment, reservations or payment', async t => {
  const f = await fixture(t);
  const body = { name: 'scope-b', email: 'shared@example.test', level: 'כיתה ח', phone: '0501234567',
    start: '2027-03-15T10:00:00+02:00', end: '2027-03-15T10:45:00+02:00', durationMin: 45, weeks: 3 };
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, name: 'missing' });
  assert.equal((await f.request(f.owner, 'POST', '/api/book', body)).status, 200);
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, email: 'unknown@example.test' });
  const own = { ...body, name: 'scope-a' };
  assert.equal((await f.request(f.tutor, 'POST', '/api/book', own)).status, 200);
  const booked = f.db.prepare('SELECT teacher_id FROM bookings_v2 WHERE student_id=? AND start>=? ORDER BY start')
    .all(f.students['scope-a'].id, new Date(body.start).toISOString());
  assert.deepEqual(booked.map(row => row.teacher_id), [2, 2, 2]);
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
