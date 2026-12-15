import '../isolate-lesson-data.mjs';
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0'; // These lessons start soon; claim them without the W1 hold.
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import * as E from '../../src/lib/server/entities.ts';
import {addLessonRequest} from '../../src/lib/server/requests.ts';
import {handle} from '../../src/lib/server/db.ts';
import * as J from '../../src/lib/server/native-learning/jobs.ts';
import {nativeLessonWorker} from '../../src/lib/server/native-learning/worker.ts';
import {bindNativePreparation} from '../../src/lib/server/native-learning/context.ts';
import {authorNativeLesson} from '../../src/lib/server/native-learning/authoring.ts';
import {saveLearnerIntake,snapshotIntakeForBooking} from '../../src/lib/server/booking-intake.ts';
import * as Q from '../../src/lib/server/booking-questionnaire.ts';
import * as P from '../../src/lib/server/plans/store.ts';
import {nativeAuthoringContext} from '../../src/lib/server/native-learning/preparation-brief.ts';
let serial=0;
function fixture(t,hours=24,request){
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2048-01-01T00:00:00Z')+(++serial)*7*86400000});
 process.env.NATIVE_PREP_HORIZON_HOURS='72';
 const code=`waiting-${serial}`,account=E.createAccount({name:'Synthetic',credential:code});
 const student=E.createStudent({code,name:'Synthetic',accountId:account.id,credential:code});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה ח',teacherId:null});
 const start=new Date(Date.now()+hours*3600000).toISOString();
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start,end:new Date(Date.parse(start)+5400000).toISOString(),durationMin:90});
 if(request)addLessonRequest({bookingId,studentId:student.id,source:'parent',text:request});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 return {bookingId,student,account,enrollment};
}
function intake(f){saveLearnerIntake(f.student.id,{grade:'כיתה ח',goals:'משוואות לינאריות'});snapshotIntakeForBooking(f.bookingId,f.student.id);}
function pause(f){const job=J.claimNativeLessonJob({bookingId:f.bookingId});assert.ok(job);return J.finishNativeLessonJob({bookingId:f.bookingId,attempt:job.attempts,state:'needs-preparation',reason:'missing_brief'});}
function raw(f){return handle().prepare('SELECT * FROM native_lesson_jobs WHERE booking_id=?').get(f.bookingId);}
for(const source of ['late intake','persisted Q1 answers'])test(`${source} wakes exactly one untouched job after worker drain`,async t=>{
 const request='הבן שלי מתקשה במשוואות ממעלה ראשונה ורוצה להתכונן למבחן';
 const f=fixture(t,24,request);let generated=0,seen;
 const enqueued=J.getNativeLessonJob(f.bookingId);
 assert.equal(enqueued.snapshot.brief.bookingRequest.text,request);
 assert.equal(nativeAuthoringContext(enqueued.snapshot.brief),null);
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test/activities',generate:async job=>{generated++;seen=job.snapshot.brief;return{bundle:{},version:'a'.repeat(64),sources:[]};},publish:async()=>({version:1}),register:async()=>{}});
 worker.queue();await worker.settled();
 const before=J.getNativeLessonJob(f.bookingId);assert.equal(before.state,'needs-preparation');assert.equal(before.reason,'missing_brief');assert.equal(generated,0);
 if(source==='late intake')intake(f);
 else{
  const form=await Q.questionnaireForBooking(f.bookingId,f.account.id,{}, {run:async()=>{throw {kind:'engine-quota'};}});
  Q.answerQuestionnaire(f.bookingId,f.account.id,{q1:'משוואות לינאריות',q2:'לא בטוחים'},form.receipt);
 }
 assert.equal(J.reconcileNativeLessonJobs(),1);
 const queued=J.getNativeLessonJob(f.bookingId);assert.equal(queued.id,before.id);assert.equal(queued.attempts,before.attempts);assert.equal(queued.state,'queued');
 assert.equal(J.reconcileNativeLessonJobs(),0);
 // Claim refresh, rather than the wakeup snapshot, remains authoritative.
 const plan=P.createPlan({studentId:f.student.id,enrollmentId:f.enrollment.id,goal:'',template:{id:'waiting',version:1,prerequisites:[],topics:[{key:'t',title:'Topic',branches:[{key:'b',title:'Branch',skills:[{key:'s',title:'משוואות לינאריות'}]}]}]}});
 const skill=P.planData(plan).nodes.find(n=>n.kind==='skill');P.addStatusEvent(plan,skill.id,'needs_review');
 worker.queue();await worker.settled();
 const done=J.getNativeLessonJob(f.bookingId);assert.equal(generated,1);assert.equal(done.state,'review');assert.equal(done.id,before.id);assert.equal(done.attempts,before.attempts+1);
 assert.equal(seen.observations[0].status,'needs_review');
 assert.deepEqual(nativeAuthoringContext(seen),{request:'משוואות לינאריות',readiness:'unknown',mode:'diagnostic-scaffolded',
  requestSource:source==='persisted Q1 answers'?'family-diagnostic':'family-intake'});
 worker.queue();await worker.settled();assert.equal(generated,1);
});
test('horizon waits until eligible and preserves identity and spend',t=>{
 const f=fixture(t,96);t.mock.timers.setTime(Date.now()+48*3600000);const before=pause(f);intake(f);
 t.mock.timers.setTime(Date.now()-48*3600000);J.reconcileNativeLessonJobs();assert.equal(J.getNativeLessonJob(f.bookingId).state,'needs-preparation');
 t.mock.timers.setTime(Date.now()+48*3600000);J.reconcileNativeLessonJobs();const after=J.getNativeLessonJob(f.bookingId);assert.equal(after.state,'queued');assert.equal(after.id,before.id);assert.equal(after.attempts,1);
});
for(const source of ['model','fallback'])test(`saved ${source} answers end the booking hold and reach the claimed brief`,async t=>{
 // This test exercises the W1 hold itself, so it runs with the default grace.
 const grace=process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;delete process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
 t.after(()=>{process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES=grace;});
 const f=fixture(t,48);
 const queued=J.getNativeLessonJob(f.bookingId);
 assert.equal(queued.state,'queued');
 assert.equal(queued.snapshot.brief.questionnaire,null);
 assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 assert.equal(Q.savedQuestionnaire(f.bookingId,f.account.id),null);
 const result=Promise.withResolvers();
 const generating=Q.questionnaireForBooking(f.bookingId,f.account.id,{},{run:()=>result.promise});
 assert.equal(Q.savedQuestionnaire(f.bookingId,f.account.id).failure,'in-progress');
 assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 t.mock.timers.tick(10*60_000);
 if(source==='model')result.resolve({questions:[{id:'q1',text:'איזה חלק עדיין קשה?',skillId:null,skillRef:null}]});
 else result.reject({kind:'engine-quota'});
 const form=await generating;
 assert.equal(form.source,source);
 assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 const answers=source==='model'?{q1:'פתרון עם סוגריים'}:{q1:'משוואות לינאריות',q2:'לא בטוחים'};
 Q.answerQuestionnaire(f.bookingId,f.account.id,answers,form.receipt);
 assert.equal(J.reconcileNativeLessonJobs(),0,'queued jobs do not need a wakeup');
 const claimed=J.claimNativeLessonJob({bookingId:f.bookingId});
 assert.equal(claimed.id,queued.id);
 assert.deepEqual(claimed.snapshot.brief.questionnaire.answers,answers);
 assert.equal(claimed.snapshot.brief.questionnaire.source,'family-diagnostic');
 if(source==='fallback')assert.equal(nativeAuthoringContext(claimed.snapshot.brief).requestSource,'family-diagnostic');
});
test('a saved tutor goal the parser cannot verify pauses without sending it to authoring',async t=>{
 const f=fixture(t);
 const request='התלמיד מתקשה במשוואות ממעלה ראשונה ורוצה להתכונן למבחן';
 const bound=bindNativePreparation({bookingId:f.bookingId,studentId:f.student.id,request,priorKnowledge:'טרם נבדק'});
 assert.equal(bound.snapshot.brief.request,request);
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),
  generate:async()=>assert.fail('unsupported tutor goal reached authoring')});
 worker.queue();await worker.settled();
 const job=J.getNativeLessonJob(f.bookingId);
 assert.equal(job.state,'needs-preparation');
 assert.equal(job.reason,'missing_brief');
 assert.equal(job.errorCode,null);
 assert.equal(job.snapshot.brief.request,request);
 assert.equal(J.reconcileNativeLessonJobs(),0);
});
test('a missing brief discovered by authoring also pauses the worker',async t=>{
 const f=fixture(t);
 intake(f);
 let entered=false;
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),access:()=>({assertCurrent(){}}),
  generate:async job=>{
   entered=true;
   const snapshot={...job.snapshot,brief:{...job.snapshot.brief,familyReported:null}};
   handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
   return authorNativeLesson(job,async()=>assert.fail('missing brief reached the generator'));
  }});
 worker.queue();await worker.settled();
 assert.ok(entered);
 const job=J.getNativeLessonJob(f.bookingId);
 assert.equal(job.state,'needs-preparation');
 assert.equal(job.reason,'missing_brief');
 assert.equal(job.errorCode,null);
});
test('protected states, markers, identity and release records remain byte exact',t=>{
 const cases=[
  ["lease_until='2048-01-02'",null],["retry_at='2048-01-02'",null],['attempts=3',null],['attempts=4',null],["reason='other_pause'",null],["state='cancelled'",null],["state='failed'",null],
  ["bundle='{}'",null],["approved_at='2048-01-01'",null],["approved_release_id='sealed'",null],
  ...['authored','validation','reviewRecheck','reviewRepair','consumed','pendingPublication'].map(key=>[null,key]),
  ['tutor',null],['student',null],['enrollment',null],['teacher',null],['start',null],['cancelled',null],['started',null],['assigned',null],['delivery',null]
 ];
 for(const [mutation,key] of cases){
  const f=fixture(t),db=handle();pause(f);intake(f);
  if(key){if(key==='reviewRecheck')db.prepare('UPDATE native_lesson_jobs SET attempts=4 WHERE booking_id=?').run(f.bookingId);const s=J.getNativeLessonJob(f.bookingId).snapshot;s[key]={consumed:true};db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(s),f.bookingId);}
  else if(mutation==='tutor'){const s=J.getNativeLessonJob(f.bookingId).snapshot;s.brief.readiness='tutor-reported';db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(s),f.bookingId);}
  else if(mutation==='student')db.prepare('UPDATE bookings_v2 SET student_id=? WHERE id=?').run(E.createStudent({code:`foreign-${serial}`,name:'Synthetic',accountId:f.account.id,credential:'test'}).id,f.bookingId);
  else if(mutation==='enrollment')db.prepare('UPDATE bookings_v2 SET enrollment_id=NULL WHERE id=?').run(f.bookingId);
  else if(mutation==='teacher'){
   const teacher=E.createTeacher({name:'Synthetic'});
   db.prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(teacher.id,f.bookingId);
  }
  else if(mutation==='start')db.prepare("UPDATE bookings_v2 SET start='2048-01-02T01:00:00Z' WHERE id=?").run(f.bookingId);
  else if(mutation==='cancelled')E.cancelBooking(f.bookingId);
  else if(mutation==='started')t.mock.timers.setTime(Date.now()+25*3600000);
  else if(mutation==='assigned')db.prepare("INSERT INTO native_games(material_id,release_id,student_id,booking_id,game_id,kind,content_json,source_file_id,source_revision,content_sha256,approved_at) VALUES(?,'synthetic',?,?,'synthetic','quiz','{}','synthetic','synthetic','synthetic','2048-01-01')").run(`waiting-${serial}`,f.student.id,f.bookingId);
  else if(mutation==='delivery')db.prepare("INSERT INTO lesson_deliveries(booking_id,materials,release_id,status,created_at,updated_at) VALUES(?,'[]','synthetic','pending','2048-01-01','2048-01-01')").run(f.bookingId);
  else db.prepare(`UPDATE native_lesson_jobs SET ${mutation} WHERE booking_id=?`).run(f.bookingId);
  const before=raw(f);J.reconcileNativeLessonJobs();assert.deepEqual(raw(f),before,mutation??key);t.mock.timers.reset();
 }
});

// Inject a competing write precisely after the fresh booking read. The production
// writer lock excludes external writers; these hooks also exercise the final CAS.
for(const change of ['snapshot','state','reason','bundle','attempts','approval','booking','effectiveTeacher','started','horizon'])test(`reconciliation fences a concurrent ${change} change`,t=>{
 const f=fixture(t),db=handle();pause(f);intake(f);
 // Historical null booking tutors resolve only through this learner's enrollment.
 if(change==='effectiveTeacher'){
  db.prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.bookingId);
  const s=J.getNativeLessonJob(f.bookingId).snapshot;s.teacherId=null;
  db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(s),f.bookingId);
 }
 const prepare=db.prepare.bind(db);let injected=false,expected;
 t.mock.method(db,'prepare',sql=>{
  const stmt=prepare(sql);
  if(!sql.startsWith('SELECT b.id,b.student_id,b.enrollment_id'))return stmt;
  return {get(...args){
   const row=stmt.get(...args);
   if(!injected){
    injected=true;
    const updates={snapshot:"snapshot=json_set(snapshot,'$.reviewRecheck',json('{\"consumed\":true}'))",state:"state='review'",reason:"reason='other_pause'",bundle:"bundle='{}'",attempts:'attempts=4',approval:"approved_release_id='sealed'"};
    if(change==='started')t.mock.timers.setTime(Date.now()+25*3600000);
    else if(change==='horizon')process.env.NATIVE_PREP_HORIZON_HOURS='1';
    else if(change==='booking')prepare("UPDATE bookings_v2 SET duration=45 WHERE id=?").run(f.bookingId);
    else if(change==='effectiveTeacher')prepare('UPDATE enrollments SET teacher_id=? WHERE id=?').run(E.createTeacher({name:'Synthetic race'}).id,f.enrollment.id);
    else prepare(`UPDATE native_lesson_jobs SET ${updates[change]} WHERE booking_id=?`).run(f.bookingId);
    expected=raw(f);
   }
   return row;
  }};
 });
 J.reconcileNativeLessonJobs();assert.ok(injected);assert.deepEqual(raw(f),expected);
});


test('a lesson that starts during a real writer-lock wait remains paused',{timeout:10000},async t=>{
 const f=fixture(t);pause(f);intake(f);t.mock.timers.reset();
 const start=Date.now()+1000,db=handle();
 db.prepare('UPDATE bookings_v2 SET start=?,end=? WHERE id=?').run(new Date(start).toISOString(),new Date(start+5400000).toISOString(),f.bookingId);
 const snapshot=J.getNativeLessonJob(f.bookingId).snapshot;snapshot.start=new Date(start).toISOString();
 db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),f.bookingId);
 const before=raw(f);
 const child=spawn(process.execPath,['--input-type=module','-e',`
  import {DatabaseSync} from 'node:sqlite';
  const db=new DatabaseSync(process.env.DB_PATH);db.exec('BEGIN IMMEDIATE');
  process.stdout.write('locked');setTimeout(()=>{db.exec('COMMIT');db.close();},1500);
 `],{env:process.env,stdio:['ignore','pipe','pipe']});
 t.after(()=>{if(child.exitCode===null)child.kill();});
 await once(child.stdout,'data');const exited=once(child,'exit');
 assert.ok(Date.now()<start,'lesson is future when recovery begins');
 const recovered=J.reconcileNativeLessonJobs();await exited;
 assert.ok(Date.now()>start,'lesson starts while recovery waits for the writer');
 assert.equal(recovered,0);assert.deepEqual(raw(f),before);
 assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
});
