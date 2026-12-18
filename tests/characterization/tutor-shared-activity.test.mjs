import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { familySession } from './harness.mjs';
import { assertHidden, fixture, now, tutorCookie } from './tutor-scope-fixture.mjs';

test('shared learner homework is scoped on every read, write and refreshed list', async t => {
  const f = await fixture(t);
  const a = f.tutor, b = tutorCookie(3), student = f.students['scope-a'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(student.id);
  const bBooking = f.booking(student, 3, 'needs-preparation');
  const insert = f.db.prepare('INSERT INTO homework(student_id,task,assigned_at,booking_id) VALUES (?,?,?,?)');
  const task = (label, booking) => Number(insert.run(student.id,label,now,booking).lastInsertRowid);
  const own = task('owned booking', f.ownBooking), foreign = task('foreign booking', bBooking);
  const legacy = task('unattributed task', null), mismatched = task('inconsistent booking', f.bBooking);
  const portal = '/api/portal/scope-a', activity = '/api/students/scope-a/activity';
  const file = join(f.dataDir, 'portal', 'scope-a.json');
  const data = JSON.parse(readFileSync(file));
  data.homework = [{ task: 'historic file task' }];
  writeFileSync(file, JSON.stringify(data));
  const link = await f.request(f.owner, 'POST', '/api/students/scope-a/link', { scope: 'student' });
  const family = await familySession((await link.json()).link);
  const read = async (cookie, method, path, body) => {
    const response = await f.request(cookie, method, path, body);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const ids = payload => payload.homework.map(h => Number(h.id)).sort((x,y) => x-y);
  const created = await read(a, 'POST', activity, { kind: 'homework', task: 'manual A', teacherId: 3, bookingId: bBooking });
  const manual = Number(created.homework.find(h => h.task === 'manual A').id);
  assert.deepEqual(ids(created), [own, manual]);
  for (const path of [portal, activity]) {
    assert.deepEqual(ids(await read(a, 'GET', path)), [own, manual]);
    assert.deepEqual(ids(await read(b, 'GET', path)), [foreign]);
  }
  for (const id of [foreign, legacy, mismatched]) {
    await assertHidden(f, 'PATCH', portal + '/homework', { id, submitted: true });
    for (const update of [{ grade:'ok' }, { grade:null }, { submitted:true }, { submitted:false }]) {
      await assertHidden(f, 'PATCH', activity, { id, kind:'homework', ...update });
    }
    await assertHidden(f, 'DELETE', activity + '?id=' + id);
  }
  f.db.prepare('UPDATE students_v2 SET progress_note=? WHERE id=?').run('Family progress', student.id);
  const updated = await read(a, 'PATCH', portal + '/homework', { id: own, submitted: true });
  assert.deepEqual(ids(updated), [own, manual]);
  assert.equal(updated.progress.note, null);
  assert.deepEqual([updated.progress.done, updated.progress.total], [1,2]);
  for (const update of [{ submitted:false }, { grade:'ok' }, { grade:null }]) {
    assert.deepEqual(ids(await read(a, 'PATCH', activity, { id: own, kind:'homework', ...update })), [own,manual]);
  }
  assert.deepEqual(ids(await read(a, 'DELETE', activity + '?id=' + manual)), [own]);
  for (const cookie of [family, f.owner]) {
    const payload = await read(cookie, 'GET', portal);
    assert.deepEqual(payload.homework.map(h => h.task).sort(), ['foreign booking','historic file task','inconsistent booking','owned booking','unattributed task']);
    const refreshed = await read(cookie, 'PATCH', portal + '/homework', { id: legacy });
    assert.equal(refreshed.homework.length, 4);
    // `family` is the child's own student link: the note is for parents only.
    assert.equal(refreshed.progress.note, cookie === f.owner ? 'Family progress' : null);
  }
  assert.equal((await read(f.owner, 'PATCH', activity, { id: legacy, kind: 'homework', grade:'redo' })).homework.find(h => +h.id === legacy).grade, 'redo');
  assert.equal((await f.request(family,'PATCH',activity,{ id: own, kind:'homework', grade:'ok' })).status, 401);
});

test('activity and portal restrict next lesson, history and session charges to the booking teacher', async t => {
  const f = await fixture(t), student = f.students['scope-a'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(student.id);
  const start = days => new Date(Date.now() + days * 86400000).toISOString();
  const seed = (booking, days, topic) => {
    const at = start(days);
    f.db.prepare('UPDATE bookings_v2 SET start=?,end=? WHERE id=?').run(at, at, booking);
    f.db.prepare("INSERT INTO lessons(slug,student,topic,at,lesson_at,status) VALUES (?,?,?,?,?,'ready')").run(topic,student.name,topic,now,at);
    if (topic !== 'ambiguous') {
      f.db.prepare('INSERT INTO learning_assignments(lesson_slug,student_id,booking_id) VALUES (?,?,?)').run(topic,student.id,booking);
    }
  };
  seed(f.ownBooking, 5, 'own');
  const foreign = f.booking(student, 3, 'needs-preparation');
  seed(foreign, 2, 'foreign');
  const ambiguous = f.booking(student, 2, 'needs-preparation');
  seed(ambiguous, -3, 'ambiguous');
  f.db.prepare('UPDATE bookings_v2 SET start=(SELECT start FROM bookings_v2 WHERE id=?) WHERE id=?').run(ambiguous, f.bBooking);
  const pay = f.db.prepare("INSERT INTO payments(account_id,student_id,booking_id,date,kind,amount_agorot,status,note) VALUES (?,?,?,'2026-01-01','single',12000,'owed',?)");
  pay.run(student.account_id, student.id, f.ownBooking, 'own charge');
  pay.run(student.account_id, student.id, foreign, 'foreign charge');
  const file = join(f.dataDir,'portal','scope-a.json'), data = JSON.parse(readFileSync(file));
  data.lessons = ['own','foreign','ambiguous','imported'].map(topic => ({ topic, date:'2026-01-01', slug:topic }));
  writeFileSync(file,JSON.stringify(data));
  const parentLink = await f.request(f.owner,'POST','/api/students/scope-a/link',{scope:'account'});
  const parent = await familySession((await parentLink.json()).link);
  const tutorCookieB = tutorCookie(3);
  for (const path of ['/api/students/scope-a/activity','/api/portal/scope-a?kind=parent']) {
    const portal = path.includes('/portal/');
    for (const cookie of portal ? [f.tutor,tutorCookieB,f.owner,parent] : [f.tutor,tutorCookieB,f.owner]) {
      const res = await f.request(cookie,'GET',path);
      assert.equal(res.status,200);
      const v = await res.json(), own = cookie === f.tutor, scoped = own || cookie === tutorCookieB;
      if (scoped) {
        assert.deepEqual(v.lessons.map(l => l.topic), [own ? 'own' : 'foreign']);
        assert.deepEqual(portal ? v.charges.map(c => c.note) : v.sessions.map(c => c.notes), [own ? 'own charge' : 'foreign charge']);
      } else {
        assert.ok(v.lessons.some(l => l.topic === 'foreign'));
        assert.ok(v.lessons.some(l => l.topic === 'own'));
        if (portal) assert.ok(v.lessons.some(l => l.topic === 'imported'));
      }
      const expected = f.db.prepare('SELECT start FROM bookings_v2 WHERE id=?').get(own ? f.ownBooking : foreign).start;
      const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(expected));
      assert.equal(v.nextLesson.date,day);
    }
  }
});

test('shared-learner portal progress uses only the viewing tutor’s plan', async t => {
  const f = await fixture(t), student = f.students['scope-a'];
  f.db.prepare("INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,'English',3)").run(student.id);
  const created = await f.request(f.tutor,'POST','/api/plans',{code:student.code,subject:'מתמטיקה',templateId:'math-5u',goal:'Practice'});
  const { plan, tree } = await created.json();
  f.db.prepare("INSERT INTO plan_events(plan_id,node_id,type,status,at) VALUES (?,?,'status','independent',?)")
    .run(plan.id,tree[0].branches[0].skills[0].id,now);
  const note = 'Learner-wide progress note';
  f.db.prepare('UPDATE students_v2 SET progress_note=? WHERE id=?').run(note,student.id);
  const link = await f.request(f.owner,'POST','/api/students/scope-a/link',{scope:'account'});
  const family = await familySession((await link.json()).link);
  for (const [cookie,kind,expectedNote] of [
    [f.tutor,'skills',null],[tutorCookie(3),'none',null],[f.owner,'skills',note],[family,'skills',note],
  ]) {
    const res = await f.request(cookie,'GET','/api/portal/scope-a');
    assert.equal(res.status,200);
    const { progress } = await res.json();
    assert.equal(progress.kind,kind);
    assert.equal(progress.note,expectedNote);
  }
});
