import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedRetired } from '../learning-archive-fixture.mjs';
import { fixture, assertHidden, now, tutorCookie } from './tutor-scope-fixture.mjs';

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
  const path = '/app/library/connection';
  const next = process.env.MEABECLICK_TEST_RUNTIME === 'next';
  const connectionLink = /href="\/app\/library\/connection"/;
  const version = f.db.prepare('PRAGMA data_version');
  for (const ready of [false, true]) {
    if (ready) seedRetired(f.db);
    for (const [cookie, isOwner] of [[f.tutor, false], [f.owner, true]]) {
      const page = await f.request(cookie, 'GET', '/app/library');
      assert.equal(page.status, 200);
      const html = (await page.text()).replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
      assert.equal(connectionLink.test(html), isOwner);
      assert.equal(/<main\b[^>]*\bdata-native-workspace\b/.test(html), ready);
      assert.equal((await f.request(cookie, 'GET', path)).status, isOwner ? 200 : 403);
    }
    for (const action of ['connect', 'verify']) {
      const actionPath = next ? '/api/frontend/library/connection?action=' + action : path + '?/' + action;
      const post = cookie => f.request(cookie, 'POST', actionPath, undefined, {
        headers: { Accept: next ? 'application/json' : 'text/html' },
        init: { body: new URLSearchParams() },
      });
      const before = version.get().data_version;
      const blocked = await post(f.tutor);
      assert.equal(blocked.status, 403, action);
      assert.deepEqual(blocked.headers.getSetCookie(), []);
      assert.equal(version.get().data_version, before);
      assert.equal((await post(f.owner)).status, 503, 'owner reaches the unconfigured provider');
    }
  }
  const stale = await f.request(tutorCookie(1, ''), 'GET', path);
  assert.equal(stale.status, next ? 307 : 302);
  assert.equal(stale.headers.get('location'), '/login?next=' + encodeURIComponent(path));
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
    start: '2027-03-15T10:00:00+02:00', end: '2027-03-15T10:45:00+02:00', durationMin: 45 };
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, name: 'missing' });
  assert.equal((await f.request(f.owner, 'POST', '/api/book', body)).status, 200);
  await assertHidden(f, 'POST', '/api/book', body, '/api/book', { ...body, email: 'unknown@example.test' });
  // The public form omits subject. POST normalizes it to mathematics before either authorization check.
  const own = { ...body, name: 'scope-a' };
  for (const subject of ['Physics', 'English']) {
    if (subject === 'English') f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(f.students['scope-a'].id);
    await assertHidden(f, 'POST', '/api/book', { ...own, subject }, '/api/book', { ...own, name: 'missing' });
  }
  assert.equal((await f.request(f.tutor, 'POST', '/api/book', own)).status, 200);
  const booked = f.db.prepare('SELECT b.teacher_id,e.subject FROM bookings_v2 b JOIN enrollments e ON e.id=b.enrollment_id WHERE b.student_id=? AND b.start>=? ORDER BY b.start')
    .all(f.students['scope-a'].id, new Date(body.start).toISOString());
  assert.deepEqual(booked.map(row => [row.teacher_id,row.subject]), [[2,'מתמטיקה']]);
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

test('business-wide endpoints require an owner', async t => {
  const f = await fixture(t);
  const routes = [
    ['GET', '/api/payments/all'], ['GET', '/api/teachers/3/availability-preview'], ['PATCH', '/api/enrollments/1', { teacherId: 3 }],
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
});

for (const demote of [false,true]) test(
  (demote ? 'Owner demotion' : 'Tutor reassignment') + ' during calendar I/O refuses the booking', async t => {
  const f = await fixture(t);
  const { createServer } = await import('node:http');
  const student = f.students['scope-a'];
  let reads = 0;
  const feed = createServer((req,res) => {
    reads++;
    if (demote) f.db.exec("UPDATE teachers SET role='tutor' WHERE role='owner'");
    else f.db.prepare('UPDATE enrollments SET teacher_id=3 WHERE student_id=?').run(student.id);
    res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
  });
  await new Promise(resolve => feed.listen(0,'127.0.0.1',resolve));
  t.after(() => { feed.closeAllConnections(); return new Promise(resolve => feed.close(resolve)); });
  f.db.prepare('UPDATE teachers SET busy_ics=? WHERE id IN (1,2)').run('http://127.0.0.1:' + feed.address().port + '/changed.ics');
  const counts = () => ['bookings_v2','payments','pending_bookings','booking_hold_slots'].map(table =>
    f.db.prepare('SELECT count(*) AS n FROM ' + table).get().n);
  const before = counts();
  const response = await f.request(demote ? f.owner : f.tutor,'POST','/api/book',{name:'scope-a',subject:'מתמטיקה',email:'shared@example.test',
    level:'כיתה ח',phone:'0501234567',start:'2027-03-15T10:00:00+02:00',end:'2027-03-15T10:45:00+02:00',durationMin:45});
  assert.ok(reads > 0);
  assert.equal(response.status,demote ? 401 : 404);
  assert.deepEqual(counts(),before);
  assert.equal(f.db.prepare('SELECT teacher_id FROM enrollments WHERE student_id=?').get(student.id).teacher_id,demote ? 2 : 3);
});

test('ledger reads, manual charges and batch mutations use the shared learner’s booking teacher', async t => {
  const f = await fixture(t), student = f.students['scope-a'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(student.id);
  const other = f.booking(student,3,'needs-preparation');
  const post = {studentCode:student.code,date:'2027-03-15',kind:'single',amountAgorot:3000};
  const create = async (cookie,bookingId) => f.request(cookie,'POST','/api/payments',{...post,bookingId});
  const mine = (await (await create(f.tutor,f.ownBooking)).json()).id;
  const theirs = (await (await create(f.owner,other)).json()).id;
  for (const bookingId of [other,null,999999]) assert.equal((await create(f.tutor,bookingId)).status,404);
  const view = await (await f.request(f.tutor,'GET','/api/payments?student=scope-a')).json();
  assert.deepEqual(view.charges.map(c => c.id),[mine]);
  assert.equal(view.balance.owedAgorot,3000);
  for (const [method,path] of [['POST','/api/payments/mark'],['DELETE','/api/payments/claim']]) {
    for (const id of [theirs,f.aCharge]) await assertHidden(f,method,path,{ids:[mine,id],status:'paid'});
    assert.equal((await f.request(f.tutor,method,path,{ids:[mine],status:'paid'})).status,200);
  }
});

test('a tutor cannot mint either family credential for a shared learner', async t => {
  const f = await fixture(t), s = f.students['scope-none'];
  f.db.prepare('UPDATE enrollments SET teacher_id=2 WHERE student_id=?').run(s.id);
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(s.id);
  for (const scope of ['account','student']) {
    await assertHidden(f,'POST','/api/students/scope-none/link',{scope},'/api/students/missing/link');
    assert.equal((await f.request(f.owner,'POST','/api/students/scope-none/link',{scope})).status,200);
  }
});

test('a booking cannot switch to a namesake when the requested email moves during calendar I/O', async t => {
  const f = await fixture(t), a = f.students['scope-a'], b = f.students['scope-none'];
  f.db.prepare('UPDATE students_v2 SET name=? WHERE id=?').run(a.name,b.id);
  f.db.prepare('UPDATE enrollments SET teacher_id=2 WHERE student_id=?').run(b.id);
  const {createServer} = await import('node:http');
  const feed = createServer((req,res) => {
    f.db.prepare('UPDATE accounts SET email=NULL WHERE id=?').run(a.account_id);
    f.db.prepare("UPDATE accounts SET email='shared@example.test' WHERE id=?").run(b.account_id);
    f.db.prepare('UPDATE enrollments SET teacher_id=3 WHERE student_id=?').run(a.id);
    res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
  });
  await new Promise(resolve => feed.listen(0,'127.0.0.1',resolve));
  t.after(() => { feed.closeAllConnections(); return new Promise(resolve => feed.close(resolve)); });
  f.db.prepare('UPDATE teachers SET busy_ics=? WHERE id=2').run('http://127.0.0.1:'+feed.address().port+'/swap.ics');
  const counts = () => ['bookings_v2','payments'].map(table => f.db.prepare('SELECT count(*) AS n FROM '+table).get().n);
  const before = counts();
  const res = await f.request(f.tutor,'POST','/api/book',{name:a.name,email:'shared@example.test',level:'כיתה ח',phone:'0501234567',
    start:'2027-03-15T10:00:00+02:00',end:'2027-03-15T10:45:00+02:00',durationMin:45});
  assert.equal(res.status,404);
  assert.equal(f.db.prepare("SELECT id FROM accounts WHERE email='shared@example.test'").get().id,b.account_id);
  assert.deepEqual(counts(),before);
});
