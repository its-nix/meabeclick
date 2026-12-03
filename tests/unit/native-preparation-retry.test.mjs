import '../isolate-lesson-data.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
import {saveLearnerIntake,snapshotIntakeForBooking} from '../../src/lib/server/booking-intake.ts';
import {nativeLessonWorker} from '../../src/lib/server/native-learning/worker.ts';
import {prepareReviewedNativeLesson} from '../../src/lib/server/native-learning/preparation-review.ts';
import {nativeReviewRules} from '../../src/lib/learning/deck/review-rules.ts';
import {registerHooks} from 'node:module';
import * as E from '../../src/lib/server/entities.ts';
import {handle} from '../../src/lib/server/db.ts';
import * as J from '../../src/lib/server/native-learning/jobs.ts';
const hooks=registerHooks({resolve(s,c,next){if(s==='$server/native-learning/worker.ts')return {url:'data:text/javascript,export function queueNativeLessonWork(){}',shortCircuit:true};if(s.startsWith('$server/'))return next(new URL('../../src/lib/server/'+s.slice(8),import.meta.url).href,c);return next(s,c);}});
after(()=>hooks.deregister());
const {POST}=await import('../../src/routes/api/native-lessons/[bookingId]/+server.ts');
const owner={teacherId:E.ownerTeacher().id,role:'owner'};
process.env.NATIVE_PREP_HORIZON_HOURS=String(24*365); // spaced synthetic bookings, including adversarial cases
let serial=0;
function fixture(){
 const key='retry-'+(++serial),a=E.createAccount({name:'Synthetic',credential:key}),s=E.createStudent({code:key,name:'Synthetic',accountId:a.id,credential:key});
 const teacher=E.createTeacher({name:key}),e=E.upsertEnrollment({studentId:s.id,subject:'מתמטיקה',level:'כיתה יא · 3 יחידות',teacherId:teacher.id});
 const start=new Date(Date.now()+serial*10800000).toISOString(),b=E.reserveBooking({studentId:s.id,enrollmentId:e.id,start,end:new Date(Date.parse(start)+5400000).toISOString(),durationMin:90});
 saveLearnerIntake(s.id,{grade:'כיתה יא',bagrutUnits:3,schoolTopics:'התפלגות נורמלית',goals:'להבין את השטח והאחוזים'});snapshotIntakeForBooking(b,s.id);
 handle().prepare("UPDATE bookings_v2 SET teacher_id=? WHERE id=?").run(teacher.id,b);
 J.enqueueNativeLesson({bookingId:b,studentId:s.id});
 const claimed=J.claimNativeLessonJob({bookingId:b});
 const snapshot={...claimed.snapshot,authored:{version:'a'.repeat(64),contextHash:'b'.repeat(64),authoringFingerprint:'c'.repeat(64),bundle:{synthetic:true}}};
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),b);
 J.failNativeLessonJob({bookingId:b,attempt:claimed.attempts,code:'native_review_blocked'});
 return {b,s,e,teacher,snapshot,input:{bookingId:b,studentId:s.id,attempt:1,tutor:owner}};
}
async function post(f,body={action:'retry',studentId:f.s.id,attempt:1},tutor=owner,mutate){
 return POST({params:{bookingId:String(f.b)},locals:{tutor},request:{headers:new Headers({'Content-Type':'application/json'}),async text(){mutate?.();return JSON.stringify(body);}}});
}
test('normal POST resumes terminal cached candidate without tutor text or snapshot changes; duplicates are idempotent',async()=>{
 const f=fixture(),before=J.getNativeLessonJob(f.b);assert.equal(before.retryAt,null);
 const response=await post(f);assert.equal(response.status,200);const job=(await response.json()).job;
 assert.equal(job.state,'queued');assert.equal(job.attempts,1);assert.deepEqual(job.snapshot,f.snapshot);
 assert.equal((await post(f)).status,200);assert.equal(J.getNativeLessonJob(f.b).attempts,1);
 const claimed=J.claimNativeLessonJob({bookingId:f.b});assert.equal(claimed.attempts,2);assert.deepEqual(claimed.snapshot,f.snapshot);
 assert.equal((await post(f)).status,200);assert.equal(J.claimNativeLessonJob({bookingId:f.b}),null);
 J.failNativeLessonJob({bookingId:f.b,attempt:2,code:'native_review_blocked'});
 assert.equal((await post(f)).status,409,'old duplicate must not authorize a third attempt');
 assert.equal((await post(f,{action:'retry',studentId:f.s.id,attempt:2})).status,200);
 J.claimNativeLessonJob({bookingId:f.b});J.failNativeLessonJob({bookingId:f.b,attempt:3,code:'native_review_blocked'});
 assert.equal((await post(f,{action:'retry',studentId:f.s.id,attempt:3})).status,409);
});
test('assigned tutor may retry; foreign student, stale attempt and initial in-flight requests fail',async()=>{
 const f=fixture(),tutor={teacherId:f.teacher.id,role:'tutor'};
 assert.equal((await post(f,{action:'retry',studentId:f.s.id+1,attempt:1},tutor)).status,409);
 assert.equal((await post(f,{action:'retry',studentId:f.s.id,attempt:0},tutor)).status,400);
 assert.equal((await post(f,undefined,tutor)).status,200);
 J.claimNativeLessonJob({bookingId:f.b});
 assert.equal((await post(f,{action:'retry',studentId:f.s.id,attempt:2},tutor)).status,409);
});
test('role, activity and assignment are rechecked after awaiting JSON',async()=>{
 for(const kind of ['role','active','assignment']){
  const f=fixture(),tutor=kind==='assignment'?{teacherId:f.teacher.id,role:'tutor'}:owner;
  const response=await post(f,undefined,tutor,()=>{
   if(kind==='assignment')handle().prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.teacherId,f.b);
   else handle().prepare(`UPDATE teachers SET ${kind==='role'?"role='tutor'":'active=0'} WHERE id=?`).run(owner.teacherId);
  });
  assert.equal(response.status,kind==='assignment'?404:401);assert.equal(J.getNativeLessonJob(f.b).state,'failed');
  handle().prepare("UPDATE teachers SET role='owner',active=1 WHERE id=?").run(owner.teacherId);
 }
});
test('cancelled, stale, sealed, approved, assigned and backoff jobs cannot reopen',async()=>{
 for(const kind of ['cancelled','stale','rescheduled','reassigned','level','sealed','approved','assigned','delivery','backoff']){
  const f=fixture(),db=handle();
  if(kind==='cancelled')E.cancelBooking(f.b);
  if(kind==='stale')db.prepare("UPDATE bookings_v2 SET start='2000-01-01' WHERE id=?").run(f.b);
  if(kind==='rescheduled')db.prepare("UPDATE bookings_v2 SET start='2099-01-01' WHERE id=?").run(f.b);
  if(kind==='reassigned')db.prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.teacherId,f.b);
  if(kind==='level')db.prepare("UPDATE enrollments SET level='כיתה ט' WHERE id=?").run(f.e.id);
  if(kind==='delivery')db.prepare("INSERT INTO native_homework_delivery(material_id,student_id,doc_id,access_mode) VALUES(?,?, 'synthetic','named')").run('native-'+J.getNativeLessonJob(f.b).id+'-homework',f.s.id);
  if(kind==='sealed')db.prepare('UPDATE native_lesson_jobs SET bundle=? WHERE booking_id=?').run(JSON.stringify({pendingPublication:{}}),f.b);
  if(kind==='approved')db.prepare("UPDATE native_lesson_jobs SET approved_release_id='retained' WHERE booking_id=?").run(f.b);
  if(kind==='assigned')db.prepare("INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature) VALUES('fixture',?,?,'retained','sig')").run('native-'+f.b+'-homework',f.b);
  if(kind==='backoff')db.prepare("UPDATE native_lesson_jobs SET retry_at='2099-01-01' WHERE booking_id=?").run(f.b);
  const before=J.getNativeLessonJob(f.b);assert.equal((await post(f)).status,409,kind);assert.deepEqual(J.getNativeLessonJob(f.b),before,kind);
 }
});

test('unauthored retry keeps unknown readiness and refreshes through the existing claim path',async()=>{
 const f=fixture(),snapshot=structuredClone(f.snapshot);delete snapshot.authored;
 snapshot.brief.assembledAt='2000-01-01';
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),f.b);
 assert.equal((await post(f)).status,200);
 assert.deepEqual(J.getNativeLessonJob(f.b).snapshot,snapshot,'POST does not refresh or invent evidence');
 const claimed=J.claimNativeLessonJob({bookingId:f.b});
 assert.notEqual(claimed.snapshot.brief.assembledAt,'2000-01-01');assert.equal(claimed.snapshot.brief.readiness,'unknown');
 assert.equal(claimed.attempts,2);assert.equal(claimed.snapshot.authored,undefined);
});

test('normal worker resumes the same cached authoring through fresh review and private draft registration',async()=>{
 // Canonical recognized wording isolates this seam from the parallel goal-parser correction.
 const f=fixture(),bundle=visualDeckFixture(),hash=v=>createHash('sha256').update(v).digest('hex');
 const authored={bundle,version:hash(JSON.stringify(bundle)),model:'synthetic',contextHash:'b'.repeat(64),authoringFingerprint:'c'.repeat(64)};
 const snapshot={...f.snapshot,authored};
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),f.b);
 // Stop other synthetic fixtures from being drained by this real worker.
 handle().prepare("UPDATE bookings_v2 SET status='cancelled' WHERE id<>?").run(f.b);
 assert.equal((await post(f)).status,200);
 let renders=0,reviews=0,publishes=0,registers=0;
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'synthetic'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test/activities',
  generate:job=>prepareReviewedNativeLesson(job,{
   generate:async()=>assert.fail('cached candidate must not be reauthored'),
   render:async()=>{renders++;return[{name:'synthetic.png',path:'/unused',sha256:hash('image')}];},
   review:async input=>{reviews++;return {version:1,status:'pass',model:input.model,provider:'openai',session:'fresh',contentHash:hash(JSON.stringify(input.bundle)),rulesHash:hash(nativeReviewRules()),evidenceHash:hash('image'),findings:[],checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true])),reviewedImages:['synthetic.png']};}
  }),publish:async()=>{publishes++;return {version:1,state:'draft'};},register:async()=>{registers++;}});
 worker.queue();await worker.settled();
 const done=J.getNativeLessonJob(f.b);
 assert.equal(done.state,'review',done.errorCode);assert.equal(done.attempts,2);
 assert.deepEqual(done.snapshot.authored,authored);assert.deepEqual(done.snapshot.brief,snapshot.brief);assert.equal(done.snapshot.brief.readiness,'unknown');
 assert.deepEqual([renders,reviews,publishes,registers],[1,1,1,1]);assert.equal(done.bundle.studentDelivery,'blocked-owner-review-required');
});

test('booking reassignment during awaited generation fences publication of the retried draft',async()=>{
 const f=fixture();handle().prepare("UPDATE bookings_v2 SET status='cancelled' WHERE id<>?").run(f.b);
 assert.equal((await post(f)).status,200);let publishes=0;
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'synthetic'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test',
  generate:async()=>{await Promise.resolve();handle().prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.teacherId,f.b);return f.snapshot.authored;},
  publish:async()=>{publishes++;return {version:1};},register:async()=>assert.fail('stale assignment must not register')});
 worker.queue();await worker.settled();assert.equal(publishes,0);assert.equal(J.getNativeLessonJob(f.b).errorCode,'paused');
});

test('legacy preparation POST cannot bypass exhausted or sealed recovery guards',async()=>{
 for(const kind of ['exhausted','sealed','approved']){
  const f=fixture(),snapshot=structuredClone(f.snapshot);
  snapshot.brief.request='התפלגות נורמלית';snapshot.brief.priorKnowledge='טרם נבדק';snapshot.brief.readiness='tutor-reported';
  handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),f.b);
  if(kind==='exhausted')handle().prepare('UPDATE native_lesson_jobs SET attempts=3 WHERE booking_id=?').run(f.b);
  if(kind==='sealed')handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE booking_id=?').run(JSON.stringify({pendingPublication:{}}),f.b);
  if(kind==='approved')handle().prepare("UPDATE native_lesson_jobs SET approved_release_id='retained' WHERE booking_id=?").run(f.b);
  const before=J.getNativeLessonJob(f.b);
  assert.equal((await post(f,{studentId:f.s.id,preparation:{request:snapshot.brief.request,priorKnowledge:snapshot.brief.priorKnowledge}})).status,409,kind);
  assert.deepEqual(J.getNativeLessonJob(f.b),before);
 }
});
test('historical NULL booking tutor remains valid but enrollment reassignment across awaits stops publication',async()=>{
 for(const boundary of ['none','generate','publish','register']){
  const f=fixture();handle().prepare("UPDATE bookings_v2 SET status='cancelled' WHERE id<>?").run(f.b);
  handle().prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.b);
  const snapshot={...f.snapshot,teacherId:null};handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),f.b);
  assert.equal((await post(f)).status,200);let published=0,registered=0;
  const mutate=()=>handle().prepare('UPDATE enrollments SET teacher_id=? WHERE id=?').run(owner.teacherId,f.e.id);
  const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'synthetic'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test',
   generate:async()=>{await Promise.resolve();if(boundary==='generate')mutate();return snapshot.authored;},
   publish:async()=>{published++;await Promise.resolve();if(boundary==='publish')mutate();return {version:1};},
   register:async()=>{registered++;await Promise.resolve();if(boundary==='register')mutate();}});
  worker.queue();await worker.settled();const job=J.getNativeLessonJob(f.b);
  assert.equal(job.state,boundary==='none'?'review':'failed',boundary);
  assert.equal(published,boundary==='generate'?0:1,boundary);
  assert.equal(registered,['generate','publish'].includes(boundary)?0:1,boundary);
 }
});
