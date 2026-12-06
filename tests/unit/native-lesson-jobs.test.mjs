import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'native-jobs-')), 'db.sqlite');
// These fixtures book years ahead; horizon behaviour has its own tests below.
const WIDE_HORIZON = String(24*365*30);
process.env.NATIVE_PREP_HORIZON_HOURS = WIDE_HORIZON;
// Questionnaire eligibility has its own tests in native-waiting-recovery and workflow-health.
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = '0';
const E = await import('../../src/lib/server/entities.ts');
const { handle } = await import('../../src/lib/server/db.ts');
const J = await import('../../src/lib/server/native-learning/jobs.ts');
const account = E.createAccount({name:'Synthetic',credential:'test'});
const student = E.createStudent({code:'native-test',name:'Same name',accountId:account.id,credential:'test'});
const second = E.createStudent({code:'native-other',name:'Same name',accountId:account.id,credential:'test'});
function booking(day = 1) {
 return E.reserveBooking({studentId:student.id,start:`2028-06-${String(day).padStart(2,'0')}T10:00:00.000Z`,end:`2028-06-${String(day).padStart(2,'0')}T11:30:00.000Z`,durationMin:90});
}
test('enqueue is durable, replay-safe and scoped by authoritative booking ownership', () => {
 const bookingId=booking();
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id});
 assert.equal(job.state,'queued');
 assert.equal(job.studentId,student.id);
 assert.equal(job.snapshot.durationMin,90);
 assert.equal(J.enqueueNativeLesson({bookingId,studentId:student.id}).id,job.id);
 assert.deepEqual(J.getNativeLessonJob(bookingId),job);
 assert.throws(()=>J.enqueueNativeLesson({bookingId,studentId:second.id}),/ownership/);
 assert.equal(handle().prepare('SELECT count(*) AS n FROM native_lesson_jobs').get().n,1);
});
test('claim leases prevent duplicate work and expired claims fence out a previous worker', () => {
 const bookingId=booking(2); J.enqueueNativeLesson({bookingId,studentId:student.id});
 const first=J.claimNativeLessonJob({bookingId});
 assert.equal(first.state,'preparing'); assert.equal(first.attempts,1);
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
 handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(bookingId);
 const recovered=J.claimNativeLessonJob({bookingId});
 assert.equal(recovered.attempts,2);
 assert.equal(J.finishNativeLessonJob({bookingId,attempt:1,state:'review',bundle:{slidesId:'stale'}}),null);
 assert.equal(J.finishNativeLessonJob({bookingId,attempt:2,state:'review',bundle:{slidesId:'synthetic'}}).bundle.slidesId,'synthetic');
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
});
test('retryable errors survive restart with backoff and bounded attempts', () => {
 const bookingId=booking(3); J.enqueueNativeLesson({bookingId,studentId:student.id});
 for(let attempt=1;attempt<=3;attempt++) {
  const job=J.claimNativeLessonJob({bookingId}); assert.equal(job.attempts,attempt);
  const failed=J.failNativeLessonJob({bookingId,attempt,code:'drive-unavailable',retryable:true});
  assert.equal(failed.state,'failed');
  assert.equal(J.claimNativeLessonJob({bookingId}),null);
  if(attempt<3) {
   assert.ok(failed.retryAt);
   handle().prepare("UPDATE native_lesson_jobs SET retry_at='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(bookingId);
  } else assert.equal(failed.retryAt,null);
 }
});
test('cancellation immediately suppresses completion and future claims', () => {
 const bookingId=booking(4); J.enqueueNativeLesson({bookingId,studentId:student.id});
 const job=J.claimNativeLessonJob({bookingId}); E.cancelBooking(bookingId);
 assert.equal(J.getNativeLessonJob(bookingId).state,'cancelled');
 assert.equal(J.finishNativeLessonJob({bookingId,attempt:job.attempts,state:'review',bundle:{slidesId:'forbidden'}}),null);
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
 assert.equal(J.enqueueNativeLesson({bookingId,studentId:student.id}).state,'cancelled');
});
test('optional preparation storage failure never fails or cancels the booking', () => {
 const bookingId=booking(5);
 handle().exec('ALTER TABLE native_lesson_jobs RENAME TO native_lesson_jobs_unavailable');
 try { assert.equal(J.enqueueNativeLessonForBooking({bookingId,studentId:student.id}),null); }
 finally { handle().exec('ALTER TABLE native_lesson_jobs_unavailable RENAME TO native_lesson_jobs'); }
 assert.equal(handle().prepare('SELECT status FROM bookings_v2 WHERE id=?').get(bookingId).status,'confirmed');
});

test('a fresh process recovers queued jobs from the same durable database', () => {
 const bookingId=booking(6); J.enqueueNativeLesson({bookingId,studentId:student.id});
 const result=spawnSync(process.execPath,['--input-type=module','-e',`
  import {claimNativeLessonJob} from './src/lib/server/native-learning/jobs.ts';
  const job=claimNativeLessonJob({bookingId:${bookingId}});
  if(job?.state!=='preparing' || job.attempts!==1) process.exit(1);
 `],{cwd:process.cwd(),env:process.env,encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.equal(J.getNativeLessonJob(bookingId).state,'preparing');
});
test('teacher job listing preserves student identity when names collide', () => {
 const bookingId=booking(7); J.enqueueNativeLesson({bookingId,studentId:student.id});
 assert.ok(J.listNativeLessonJobs({studentId:student.id}).some(job=>job.bookingId===bookingId));
 assert.deepEqual(J.listNativeLessonJobs({studentId:second.id}),[]);
});
test('reconciliation recovers a confirmed booking missed by enqueue without duplicating jobs', () => {
 const bookingId=booking(8);
 J.reconcileNativeLessonJobs();
 assert.equal(J.getNativeLessonJob(bookingId).state,'queued');
 assert.equal(J.reconcileNativeLessonJobs(),0);
});
test('restart reconciliation includes upcoming bookings and post-activation recovery but excludes pre-activation past history', () => {
 const db=handle();
 const activation=db.prepare('SELECT applied_at FROM schema_version WHERE version=40').get().applied_at;
 const oldId=E.reserveBooking({studentId:student.id,start:'2030-03-01T10:00:00.000Z',end:'2030-03-01T11:30:00.000Z',durationMin:90});
 const missedId=E.reserveBooking({studentId:student.id,start:'2020-03-01T10:00:00.000Z',end:'2020-03-01T11:30:00.000Z',durationMin:90});
 const historicalId=E.reserveBooking({studentId:student.id,start:'2020-03-02T10:00:00.000Z',end:'2020-03-02T11:30:00.000Z',durationMin:90});
 db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run(new Date(Date.parse(activation)-1000).toISOString(),historicalId);
 db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run(new Date(Date.parse(activation)-1000).toISOString(),oldId);
 db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run(new Date(Date.parse(activation)+1000).toISOString(),missedId);
 db.exec('ALTER TABLE native_lesson_jobs RENAME TO native_lesson_jobs_unavailable');
 try { assert.equal(J.enqueueNativeLessonForBooking({bookingId:missedId,studentId:student.id}),null); }
 finally { db.exec('ALTER TABLE native_lesson_jobs_unavailable RENAME TO native_lesson_jobs'); }
 const restart=spawnSync(process.execPath,['--input-type=module','-e',`
  import {reconcileNativeLessonJobs} from './src/lib/server/native-learning/jobs.ts';
  reconcileNativeLessonJobs();
 `],{cwd:process.cwd(),env:process.env,encoding:'utf8'});
 assert.equal(restart.status,0,restart.stderr);
 assert.equal(J.getNativeLessonJob(missedId)?.state,'queued');
 assert.equal(J.getNativeLessonJob(oldId)?.state,'queued');
 assert.equal(J.getNativeLessonJob(historicalId),null);
});
test('only one active worker may prepare a student across different booking jobs', () => {
 const learner=E.createStudent({code:'native-concurrency',name:'Synthetic concurrency',accountId:account.id,credential:'test'});
 const firstId=E.reserveBooking({studentId:learner.id,start:'2033-03-01T10:00:00.000Z',end:'2033-03-01T11:30:00.000Z',durationMin:90});
 const secondId=E.reserveBooking({studentId:learner.id,start:'2033-03-02T10:00:00.000Z',end:'2033-03-02T11:30:00.000Z',durationMin:90});
 for(const bookingId of [firstId,secondId]) J.enqueueNativeLesson({bookingId,studentId:learner.id});
 const first=J.claimNativeLessonJob({bookingId:firstId}); assert.ok(first);
 assert.equal(J.claimNativeLessonJob({bookingId:secondId}),null);
 handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(firstId);
 assert.ok(J.claimNativeLessonJob({bookingId:secondId}));
});
test('reconciliation compares offset booking starts as instants at the upcoming boundary', (t) => {
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2036-04-15T11:30:00.000Z')});
 const db=handle();
 // 12:30 +02 is 10:30 UTC: already started, although its wall time sorts later.
 const pastId=E.reserveBooking({studentId:student.id,start:'2036-04-15T12:30:00.000+02:00',end:'2036-04-15T13:00:00.000+02:00',durationMin:30});
 // 10:30 -02 is 12:30 UTC: upcoming, although its wall time sorts earlier.
 const futureId=E.reserveBooking({studentId:student.id,start:'2036-04-15T10:30:00.000-02:00',end:'2036-04-15T11:00:00.000-02:00',durationMin:30});
 assert.ok(pastId); assert.ok(futureId);
 for(const id of [pastId,futureId]) db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',id);
 J.reconcileNativeLessonJobs();
 assert.equal(J.getNativeLessonJob(pastId),null,'a pre-activation booking already started in UTC is historical');
 assert.equal(J.getNativeLessonJob(futureId)?.state,'queued','an upcoming booking is eligible regardless of its offset');
});

const P = await import('../../src/lib/server/plans/store.ts');
const R = await import('../../src/lib/server/reports/store.ts');
const C = await import('../../src/lib/server/native-learning/context.ts');
let prepSerial = 0;
function learner() {
 const code=`prep-timing-${++prepSerial}`;
 const s=E.createStudent({code,name:'Synthetic timing',accountId:account.id,credential:code});
 const e=E.upsertEnrollment({studentId:s.id,subject:'מתמטיקה',level:'כיתה י · 4 יחידות',teacherId:null});
 const plan=P.createPlan({studentId:s.id,enrollmentId:e.id,template:{id:'timing',version:1,prerequisites:[],topics:[{key:'t',title:'Topic',branches:[{key:'b',title:'Branch',skills:[{key:'s',title:'Timing skill'}]}]}]},goal:'Synthetic goal'});
 const node=P.planData(plan).nodes.find(n=>n.kind==='skill').id;
 const book=(start,minutes=90)=>E.reserveBooking({studentId:s.id,enrollmentId:e.id,start,end:new Date(Date.parse(start)+minutes*60000).toISOString(),durationMin:minutes});
 return {s,e,plan,node,book};
}
// Earlier tests leave queued jobs behind, so horizon tests claim by booking id.
function withHorizon(t,hours,now) {
 process.env.NATIVE_PREP_HORIZON_HOURS=String(hours);
 t.after(()=>{process.env.NATIVE_PREP_HORIZON_HOURS=WIDE_HORIZON;});
 t.mock.timers.enable({apis:['Date'],now:Date.parse(now)});
}
test('a job beyond the preparation horizon stays queued and becomes claimable inside it', (t) => {
 withHorizon(t,72,'2040-01-01T00:00:00.000Z');
 const near=learner(),far=learner();
 const nearId=near.book('2040-01-02T10:00:00.000Z'),farId=far.book('2040-01-10T10:00:00.000Z');
 J.enqueueNativeLesson({bookingId:nearId,studentId:near.s.id});J.enqueueNativeLesson({bookingId:farId,studentId:far.s.id});
 assert.equal(J.claimNativeLessonJob({bookingId:farId}),null,'explicit claims obey the horizon too');
 const first=J.claimNativeLessonJob({bookingId:nearId});assert.equal(first.bookingId,nearId);
 assert.equal(J.claimNativeLessonJob({bookingId:farId}),null);
 assert.equal(J.getNativeLessonJob(farId).state,'queued');
 t.mock.timers.setTime(Date.parse('2040-01-07T11:00:00.000Z'));
 assert.equal(J.claimNativeLessonJob({bookingId:farId}).bookingId,farId);
});
test('an invalid horizon falls back to the 72 hour default', (t) => {
 withHorizon(t,'not-a-number','2041-01-01T00:00:00.000Z');
 const f=learner();const inside=f.book('2041-01-03T23:00:00.000Z'),outside=learner();const beyond=outside.book('2041-01-04T01:00:00.000Z');
 J.enqueueNativeLesson({bookingId:inside,studentId:f.s.id});J.enqueueNativeLesson({bookingId:beyond,studentId:outside.s.id});
 assert.equal(J.claimNativeLessonJob({bookingId:beyond}),null);
 assert.ok(J.claimNativeLessonJob({bookingId:inside}));
});
test('an existing weekly booking is prepared from evidence recorded after the first lesson', (t) => {
 withHorizon(t,72,'2042-03-01T08:00:00.000Z');
 const f=learner();const db=handle();
 const firstId=f.book('2042-03-02T10:00:00.000Z'),secondId=f.book('2042-03-09T10:00:00.000Z');
 db.prepare('UPDATE bookings_v2 SET series_id=? WHERE id IN (?,?)').run(firstId,firstId,secondId);
 J.enqueueNativeLesson({bookingId:firstId,studentId:f.s.id});
 J.reconcileNativeLessonJobs();
 const enqueued=J.getNativeLessonJob(secondId).snapshot.brief;
 assert.deepEqual(enqueued.reports,[]);assert.deepEqual(enqueued.homework,[]);assert.deepEqual(enqueued.practice,[]);
 const first=J.claimNativeLessonJob({bookingId:firstId});assert.equal(first.bookingId,firstId);
 assert.equal(J.claimNativeLessonJob({bookingId:secondId}),null,'occurrence 2 is not prepared from today\'s evidence');
 J.finishNativeLessonJob({bookingId:firstId,attempt:first.attempts,state:'needs-preparation',reason:'missing_brief'});
 // Lesson 1 happens, then a report, graded homework and a game are recorded.
 t.mock.timers.setTime(Date.parse('2042-03-02T12:00:00.000Z'));
 R.fileReport({bookingId:firstId,note:'private',entries:[{nodeId:f.node,status:'needs_review'}],coverage:{source:'manual',topics:[{title:'Linear functions',covered:true,comment:null}]},expectedFiling:0});
 db.prepare("INSERT INTO homework(student_id,task,assigned_at,submitted_at,submitted_by,graded_at,grade,graded_by,node_id) VALUES(?,?,?,?,?,?,?,?,?)").run(f.s.id,'Slope worksheet','2042-03-02','2042-03-04','student','2042-03-05','redo','teacher',f.node);
 db.prepare("INSERT INTO native_results(student_id,booking_id,game_id,round_id,outcome,attempts,at) VALUES(?,?,'slope-game','r1','incorrect',3,'2042-03-05')").run(f.s.id,firstId);
 assert.equal(J.claimNativeLessonJob({bookingId:secondId}),null,'still beyond the horizon');
 t.mock.timers.setTime(Date.parse('2042-03-06T12:00:00.000Z'));
 const second=J.claimNativeLessonJob({bookingId:secondId});
 assert.equal(second.bookingId,secondId);
 const brief=second.snapshot.brief;
 assert.equal(brief.reports[0].coverage[0].title,'Linear functions');
 assert.equal(brief.reports[0].skills[0].status,'needs_review');
 assert.equal(brief.homework[0].grade,'redo');
 assert.equal(brief.practice[0].gameId,'slope-game');
 assert.equal(brief.recommendations[0].skill,'Timing skill');
 assert.deepEqual(J.getNativeLessonJob(secondId).snapshot.brief,brief,'the refreshed brief is durable');
 assert.equal(J.getNativeLessonJob(secondId).id,second.id);
});
test('refresh keeps tutor-entered context verbatim while updating evidence', (t) => {
 withHorizon(t,72,'2043-05-01T08:00:00.000Z');
 const f=learner();const bookingId=f.book('2043-05-02T10:00:00.000Z');
 J.enqueueNativeLesson({bookingId,studentId:f.s.id});
 C.bindNativePreparation({bookingId,studentId:f.s.id,request:'Tutor lesson goal',priorKnowledge:'Tutor observed knowledge'});
 P.addStatusEvent(f.plan,f.node,'guided');
 const job=J.claimNativeLessonJob({bookingId});
 const brief=job.snapshot.brief;
 assert.deepEqual([brief.request,brief.priorKnowledge,brief.topic,brief.readiness,brief.missing],['Tutor lesson goal','Tutor observed knowledge','Tutor lesson goal','tutor-reported',[]]);
 assert.equal(brief.observations[0].status,'guided');
});
test('authored or publishing jobs are never refreshed', (t) => {
 withHorizon(t,72,'2044-05-01T08:00:00.000Z');
 const db=handle();
 for(const [mode,start] of [['authored','2044-05-02T10:00:00.000Z'],['bundle','2044-05-02T14:00:00.000Z']]){
  const f=learner();const bookingId=f.book(start);
  J.enqueueNativeLesson({bookingId,studentId:f.s.id});
  const job=J.claimNativeLessonJob({bookingId});
  if(mode==='authored'){
   const snapshot={...job.snapshot,authored:{version:'x'.repeat(64),bundle:{}}};
   db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
  } else assert.ok(J.cacheNativePublication({bookingId,attempt:job.attempts,publication:{receipt:{},sourceVersion:'v',archiveId:'a'}}));
  J.failNativeLessonJob({bookingId,attempt:job.attempts,code:'quota',retryable:true});
  const before=J.getNativeLessonJob(bookingId);
  P.addStatusEvent(f.plan,f.node,'needs_review');
  db.prepare("UPDATE native_lesson_jobs SET retry_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
  const again=J.claimNativeLessonJob({bookingId});
  assert.equal(again.attempts,2);
  assert.deepEqual(again.snapshot,before.snapshot,mode);
  assert.deepEqual(again.bundle,before.bundle,mode);
 }
});
test('recovery sweep keeps job identity, is idempotent and obeys the horizon', (t) => {
 withHorizon(t,72,'2045-01-01T00:00:00.000Z');
 const f=learner();const farId=f.book('2045-02-01T10:00:00.000Z');
 J.reconcileNativeLessonJobs();
 const job=J.getNativeLessonJob(farId);assert.equal(job.state,'queued');
 assert.equal(J.reconcileNativeLessonJobs(),0);
 assert.equal(J.getNativeLessonJob(farId).id,job.id);
 assert.equal(J.claimNativeLessonJob({bookingId:farId}),null);
 t.mock.timers.setTime(Date.parse('2045-01-30T12:00:00.000Z'));
 assert.equal(J.reconcileNativeLessonJobs(),0);
 assert.equal(J.claimNativeLessonJob({bookingId:farId}).id,job.id);
});

test('persistent refresh failure releases the lease, backs off and lets the next booking run', t=>{
 withHorizon(t,72,'2026-01-01T00:00:00.000Z');
 const f=learner(),bad=f.book('2026-01-02T10:00:00.000Z'),good=f.book('2026-01-03T10:00:00.000Z');
 for(const bookingId of [bad,good])J.enqueueNativeLesson({bookingId,studentId:f.s.id});
 C.bindNativePreparation({bookingId:bad,studentId:f.s.id,request:'Synthetic goal',priorKnowledge:'Synthetic readiness'});
 const before=J.getNativeLessonJob(bad);
 handle().exec(`CREATE TEMP TRIGGER reject_refresh BEFORE UPDATE OF snapshot ON native_lesson_jobs
 WHEN NEW.id=${before.id} BEGIN SELECT RAISE(ABORT,'private synthetic detail'); END`);
 t.after(()=>handle().exec('DROP TRIGGER reject_refresh'));
 assert.equal(J.claimNativeLessonJob().bookingId,good);
 J.finishNativeLessonJob({bookingId:good,attempt:1,state:'review'});
 for(let attempt=1;attempt<=3;attempt++){
  const failed=J.getNativeLessonJob(bad);
  assert.deepEqual(failed.snapshot,before.snapshot);
  assert.equal(failed.attempts,attempt);
  assert.equal(failed.errorCode,'native_evidence_refresh');
  assert.equal(failed.state,'failed');
  assert.equal(failed.leaseUntil,null);
  assert.equal(J.claimNativeLessonJob({bookingId:bad}),null);
  if(attempt<3){
   assert.equal(Date.parse(failed.retryAt)-Date.now(),60000*attempt);
   t.mock.timers.setTime(Date.parse(failed.retryAt));
   assert.equal(J.claimNativeLessonJob({bookingId:bad}),null);
  }else{
   assert.equal(failed.retryAt,null);
   t.mock.timers.setTime(Date.now()+86400000);
   assert.equal(J.claimNativeLessonJob({bookingId:bad}),null);
   assert.equal(J.getNativeLessonJob(bad).attempts,3);
  }
 }
});
test('W2 a lost lease is reclaimed only up to the attempt cap, then becomes terminal', () => {
 const learner=E.createStudent({code:'native-lease-cap',name:'Lease cap',accountId:account.id,credential:'test'});
 const bookingId=E.reserveBooking({studentId:learner.id,start:'2034-05-01T10:00:00.000Z',end:'2034-05-01T11:30:00.000Z',durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:learner.id});
 const expire=()=>handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(bookingId);
 for(let attempt=1;attempt<=3;attempt++){
  assert.equal(J.claimNativeLessonJob({bookingId}).attempts,attempt);
  expire();
 }
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
 const job=J.getNativeLessonJob(bookingId);
 assert.equal(job.state,'failed');assert.equal(job.errorCode,'native_lease_expired');
 assert.equal(job.leaseUntil,null);assert.equal(job.retryAt,null);assert.equal(job.attempts,3);
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
});
test('W2 quota retries and tutor requeues spend no lease expiries', () => {
 const {bindNativePreparation}=C;
 const learner=E.createStudent({code:'native-quota-before-lease',name:'Quota and lease',accountId:account.id,credential:'test'});
 const enrollment=E.upsertEnrollment({studentId:learner.id,subject:'מתמטיקה',level:'כיתה ח',teacherId:null});
 const start='2034-05-03T10:00:00.000Z';
 const bookingId=E.reserveBooking({studentId:learner.id,enrollmentId:enrollment.id,start,end:'2034-05-03T11:30:00.000Z',durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:learner.id});
 const db=handle(),past='2000-01-01T00:00:00.000Z';
 const expiries=()=>db.prepare('SELECT lease_expiries FROM native_lesson_jobs WHERE booking_id=?').get(bookingId).lease_expiries;
 for(let attempt=1;attempt<=3;attempt++){
  assert.equal(J.claimNativeLessonJob({bookingId}).attempts,attempt);
  const reset=new Date(Date.now()+60_000).toISOString();
  assert.equal(J.failNativeLessonJob({bookingId,attempt,code:'engine-quota',quota:{reset,lessonStart:start}}).retryAt,reset);
  db.prepare('UPDATE native_lesson_jobs SET retry_at=? WHERE booking_id=?').run(past,bookingId);
 }
 assert.equal(J.claimNativeLessonJob({bookingId}).attempts,4);
 const transient=J.failNativeLessonJob({bookingId,attempt:4,code:'native_preparation_failed',retryable:true});
 assert.ok(transient.retryAt,'three provider-directed waits leave the transient retry budget available');
 bindNativePreparation({bookingId,studentId:learner.id,request:'לתרגל משוואות',priorKnowledge:'פותר משוואה עם עזרה'});
 assert.equal(J.claimNativeLessonJob({bookingId}).attempts,5);
 assert.equal(expiries(),0);
 for(let loss=1;loss<=3;loss++){
  db.prepare('UPDATE native_lesson_jobs SET lease_until=? WHERE booking_id=?').run(past,bookingId);
  const next=J.claimNativeLessonJob({bookingId});
  assert.equal(expiries(),loss);
  assert.equal(next?.attempts??null,loss<3?5+loss:null);
 }
 assert.equal(J.getNativeLessonJob(bookingId).errorCode,'native_lease_expired');
 C.retryNativePreparation({bookingId,studentId:learner.id,teacherId:null});
 assert.equal(expiries(),0,'a tutor restart after the terminal failure gets a fresh crash budget');
 assert.equal(J.claimNativeLessonJob({bookingId}).attempts,8);
 db.prepare('UPDATE native_lesson_jobs SET lease_until=? WHERE booking_id=?').run(past,bookingId);
 assert.equal(J.claimNativeLessonJob({bookingId}).attempts,9);
 const failed=J.failNativeLessonJob({bookingId,attempt:9,code:'native_preparation_failed',retryable:true});
 assert.ok(failed.retryAt,'a crash and prior attempt tokens do not consume the transient retry budget');
 db.prepare('UPDATE native_lesson_jobs SET retry_at=? WHERE booking_id=?').run(past,bookingId);
 assert.equal(J.claimNativeLessonJob({bookingId}).attempts,10);
});
test('W2 repeated provider-directed waits stop at their own cap',()=>{
 const learner=E.createStudent({code:'native-quota-cap',name:'Quota cap',accountId:account.id,credential:'test'});
 const start='2034-05-05T10:00:00.000Z';
 const bookingId=E.reserveBooking({studentId:learner.id,start,end:'2034-05-05T11:30:00.000Z',durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:learner.id});
 const db=handle();
 for(let attempt=1;attempt<=9;attempt++){
  assert.equal(J.claimNativeLessonJob({bookingId}).attempts,attempt);
  const reset=new Date(Date.now()+60_000).toISOString();
  const failed=J.failNativeLessonJob({bookingId,attempt,code:'engine-quota',quota:{reset,lessonStart:start}});
  assert.equal(failed.retryAt,attempt<9?reset:null);
  if(failed.retryAt)db.prepare("UPDATE native_lesson_jobs SET retry_at='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(bookingId);
 }
 assert.equal(J.claimNativeLessonJob({bookingId}),null);
 const counts=db.prepare('SELECT quota_waits,retry_failures,lease_expiries FROM native_lesson_jobs WHERE booking_id=?').get(bookingId);
 assert.deepEqual({...counts},{quota_waits:8,retry_failures:0,lease_expiries:0});
});
