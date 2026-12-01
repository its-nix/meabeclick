import '../isolate-lesson-data.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import * as E from '../../src/lib/server/entities.ts';
import {handle} from '../../src/lib/server/db.ts';
import * as J from '../../src/lib/server/native-learning/jobs.ts';
import {bindNativePreparation} from '../../src/lib/server/native-learning/context.ts';
import {authorNativeLesson} from '../../src/lib/server/native-learning/authoring.ts';
import {prepareReviewedNativeLesson} from '../../src/lib/server/native-learning/preparation-review.ts';
import {nativeReviewRules} from '../../src/lib/learning/deck/review-rules.ts';
import renderer from '../../src/lib/server/native-learning/renderer-manifest.json' with {type:'json'};
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
const hooks=registerHooks({resolve(s,c,next){if(s==='$server/native-learning/worker.ts')return {url:'data:text/javascript,export function queueNativeLessonWork(){}',shortCircuit:true};if(s.startsWith('$server/'))return next(new URL('../../src/lib/server/'+s.slice(8),import.meta.url).href,c);return next(s,c);}});
after(()=>{hooks.deregister();delete process.env.NATIVE_REVIEW_RECHECK_GRANT;});
const {POST}=await import('../../src/routes/api/native-lessons/[bookingId]/+server.ts');
const hash=v=>createHash('sha256').update(v).digest('hex'),owner={teacherId:E.ownerTeacher().id,role:'owner'};
const checks=['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'];
let serial=0;
function fixture(){
 const key='recheck-'+(++serial),account=E.createAccount({name:'Synthetic',credential:key}),student=E.createStudent({code:key,name:'Synthetic',accountId:account.id,credential:key});
 const teacher=E.createTeacher({name:key}),enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'3 יחידות',teacherId:teacher.id});
 const start=Date.now()+3600000,bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,teacherId:teacher.id,start:new Date(start).toISOString(),end:new Date(start+5400000).toISOString(),durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});bindNativePreparation({bookingId,studentId:student.id,request:'להבין את השטח והאחוזים',priorKnowledge:'מבין ממוצע ומתקשה באחוזים'});
 const bundle=visualDeckFixture(),authored={bundle,version:hash(JSON.stringify(bundle)),model:'synthetic',contextHash:'b'.repeat(64),authoringFingerprint:'c'.repeat(64)};
 const validation=report({bundle,model:authored.model},'revise'),validationBinding={version:1,contentHash:authored.version,evidenceHash:validation.evidenceHash,rendererHash:'d'.repeat(64),reviewRulesHash:validation.rulesHash,contextHash:'e'.repeat(64)};
 const snapshot={...J.getNativeLessonJob(bookingId).snapshot,authored,reviewRepair:{count:1,parentVersion:'f'.repeat(64)},authoredParent:{retained:true},reviewParentValidation:{retained:true},validation,validationBinding};
 handle().prepare("UPDATE native_lesson_jobs SET state='failed',attempts=3,error_code='native_review_revise',snapshot=? WHERE booking_id=?").run(JSON.stringify(snapshot),bookingId);
 const body={action:'recheck-review',studentId:student.id,attempt:3,candidateVersion:authored.version,rendererHash:renderer.rendererHash};
 const grant={bookingId,studentId:student.id,attempt:3,candidateVersion:authored.version,rendererHash:renderer.rendererHash,reviewRulesHash:hash(nativeReviewRules())};
 process.env.NATIVE_REVIEW_RECHECK_GRANT=JSON.stringify(grant);
 return {bookingId,student,teacher,enrollment,snapshot,body,grant};
}
function report(input,status='pass'){return {version:1,status,model:input.model,provider:'openai',session:'fresh',contentHash:hash(JSON.stringify(input.bundle)),rulesHash:hash(nativeReviewRules()),evidenceHash:hash('evidence'),findings:status==='pass'?[]:[{severity:'major',target:'lesson',issue:'Synthetic issue',requestedChange:'Synthetic correction'}],checks:Object.fromEntries(checks.map(k=>[k,status==='pass'])),reviewedImages:['image.png']};}
async function post(f,body=f.body,tutor=owner,mutate){return POST({params:{bookingId:String(f.bookingId)},locals:{tutor},request:{headers:new Headers({'Content-Type':'application/json'}),async text(){mutate?.();return JSON.stringify(body);}}});}
function snapshot(f,change){const job=J.getNativeLessonJob(f.bookingId),s=job.snapshot;change(s);handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(s),job.id);}
function deps(status='pass'){return {generate:async()=>assert.fail('NO creator'),render:async()=>[{name:'image.png',path:'/unused',sha256:hash('image')}],review:async input=>report(input,status)};}
test('owner reserves once, preserves failed evidence and immutable cache; claim is monotonic and cannot reclaim',async()=>{
 const f=fixture();assert.equal((await post(f)).status,200);
 let job=J.getNativeLessonJob(f.bookingId);assert.equal(job.attempts,3);assert.equal(job.state,'queued');
 assert.deepEqual(job.snapshot.authored,f.snapshot.authored);assert.deepEqual(job.snapshot.validation,f.snapshot.validation);
 assert.deepEqual(job.snapshot.reviewRecheck.previous.validation,f.snapshot.validation);assert.deepEqual(job.snapshot.reviewRecheck.previous.validationBinding,f.snapshot.validationBinding);
 assert.equal((await post(f)).status,200);job=J.claimNativeLessonJob({bookingId:f.bookingId});assert.equal(job.attempts,4);
 assert.equal((await post(f)).status,200);assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01' WHERE id=?").run(job.id);
 assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null,'crashed paid work must never be reclaimed');
});
test('default off, malformed/foreign grant and stale evidence inputs leave the exhausted failure untouched',async()=>{
 for(const kind of ['off','malformed','foreign','extra','grant-rules','grant-renderer','attempt','candidate','renderer','binding','unchanged-renderer','old-content','old-evidence','old-rules','pass','error']){
  const f=fixture();
  if(kind==='off')delete process.env.NATIVE_REVIEW_RECHECK_GRANT;
  if(kind==='malformed')process.env.NATIVE_REVIEW_RECHECK_GRANT='true';
  if(kind==='foreign')process.env.NATIVE_REVIEW_RECHECK_GRANT=JSON.stringify({...f.grant,bookingId:f.bookingId+1});
  if(kind==='extra')process.env.NATIVE_REVIEW_RECHECK_GRANT=JSON.stringify({...f.grant,enabled:true});
  if(kind==='grant-rules')process.env.NATIVE_REVIEW_RECHECK_GRANT=JSON.stringify({...f.grant,reviewRulesHash:'0'.repeat(64)});
  if(kind==='grant-renderer')process.env.NATIVE_REVIEW_RECHECK_GRANT=JSON.stringify({...f.grant,rendererHash:'0'.repeat(64)});
  if(kind==='attempt')f.body.attempt=2;
  if(kind==='candidate')f.body.candidateVersion='0'.repeat(64);
  if(kind==='renderer')f.body.rendererHash='0'.repeat(64);
  if(kind==='binding')snapshot(f,s=>delete s.validationBinding);
  if(kind==='unchanged-renderer')snapshot(f,s=>s.validationBinding.rendererHash=renderer.rendererHash);
  if(kind==='old-content')snapshot(f,s=>s.validationBinding.contentHash='0'.repeat(64));
  if(kind==='old-evidence')snapshot(f,s=>s.validationBinding.evidenceHash='0'.repeat(64));
  if(kind==='old-rules')snapshot(f,s=>s.validationBinding.reviewRulesHash='0'.repeat(64));
  if(kind==='pass')snapshot(f,s=>s.validation.status='pass');
  if(kind==='error')handle().prepare("UPDATE native_lesson_jobs SET error_code='engine-quota' WHERE booking_id=?").run(f.bookingId);
  const before=J.getNativeLessonJob(f.bookingId);assert.notEqual((await post(f)).status,200,kind);assert.deepEqual(J.getNativeLessonJob(f.bookingId),before,kind);
 }
});
test('only a current owner may reserve, including role/activity changes across request await',async()=>{
 for(const kind of ['tutor','owner-role','owner-active','assignment','enrollment','start','subject','level','student']){
  const f=fixture(),tutor=kind==='tutor'?{teacherId:f.teacher.id,role:'tutor'}:owner;
  const before=J.getNativeLessonJob(f.bookingId);
  const response=await post(f,f.body,tutor,()=>{
   const db=handle();
   if(kind==='owner-role')db.prepare("UPDATE teachers SET role='tutor' WHERE id=?").run(owner.teacherId);
   if(kind==='owner-active')db.prepare('UPDATE teachers SET active=0 WHERE id=?').run(owner.teacherId);
   if(kind==='assignment')db.prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.teacherId,f.bookingId);
   if(kind==='enrollment')db.prepare('UPDATE bookings_v2 SET enrollment_id=NULL WHERE id=?').run(f.bookingId);
   if(kind==='start')db.prepare("UPDATE bookings_v2 SET start='2099-01-01' WHERE id=?").run(f.bookingId);
   if(kind==='subject'||kind==='level')db.prepare(`UPDATE enrollments SET ${kind}='changed' WHERE id=?`).run(f.enrollment.id);
   if(kind==='student')f.body.studentId++;
  });
  assert.notEqual(response.status,200,kind);assert.deepEqual(J.getNativeLessonJob(f.bookingId),before,kind);
  handle().prepare("UPDATE teachers SET role='owner',active=1 WHERE id=?").run(owner.teacherId);
 }
});
test('sealed, approved, assigned, delivered, cancelled and past bookings cannot reopen by any POST shape',async()=>{
 for(const kind of ['sealed','approved','assigned','delivered','cancelled','past','retry-at']){
  const f=fixture(),db=handle(),job=J.getNativeLessonJob(f.bookingId);
  if(kind==='sealed')db.prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?').run(JSON.stringify({pendingPublication:{}}),job.id);
  if(kind==='approved')db.prepare("UPDATE native_lesson_jobs SET approved_at='retained' WHERE id=?").run(job.id);
  if(kind==='assigned')db.prepare("INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature) VALUES('fixture',?,?,'retained','sig')").run('synthetic-'+job.id,f.bookingId);
  if(kind==='delivered')db.prepare("INSERT INTO native_homework_delivery(material_id,student_id,doc_id,access_mode) VALUES(?,?,'synthetic','named')").run('native-'+job.id+'-homework',f.student.id);
  if(kind==='cancelled')E.cancelBooking(f.bookingId);
  if(kind==='past')db.prepare("UPDATE bookings_v2 SET start='2000-01-01' WHERE id=?").run(f.bookingId);
  if(kind==='retry-at')db.prepare("UPDATE native_lesson_jobs SET retry_at='2099-01-01' WHERE id=?").run(job.id);
  const before=J.getNativeLessonJob(f.bookingId);
  for(const body of [f.body,{action:'retry',studentId:f.student.id,attempt:3},{studentId:f.student.id,preparation:{request:f.snapshot.brief.request,priorKnowledge:f.snapshot.brief.priorKnowledge}}])assert.notEqual((await post(f,body)).status,200,kind);
  assert.deepEqual(J.getNativeLessonJob(f.bookingId),before);
 }
});
test('missing/mutated cache and context are rejected before creator engineInfo or generate at both boundaries',async()=>{
 for(const kind of ['missing','body','version','context','fingerprint','brief','repair-count','review-feedback']){
  const f=fixture();assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});
  if(kind!=='review-feedback')snapshot(f,s=>{
   if(kind==='missing')delete s.authored;
   if(kind==='body')s.authored.bundle.title+='changed';
   if(kind==='version')s.authored.version='0'.repeat(64);
   if(kind==='context')s.authored.contextHash='0'.repeat(64);
   if(kind==='fingerprint')s.authored.authoringFingerprint='0'.repeat(64);
   if(kind==='brief')s.brief.priorKnowledge='changed';
   if(kind==='repair-count')s.reviewRepair.count=0;
  });
  let generated=0,engineInfo=0,reviewGenerated=0,rendered=0,reviewed=0;
  await assert.rejects(authorNativeLesson(job,async()=>{generated++;throw Error('forbidden creator');},()=>{engineInfo++;throw Error('forbidden engineInfo');},kind==='review-feedback'?{parentVersion:f.snapshot.authored.version,findings:f.snapshot.validation.findings}:undefined));
  if(kind!=='review-feedback')await assert.rejects(prepareReviewedNativeLesson(job,{...deps(),generate:async()=>{reviewGenerated++;throw Error('forbidden creator');},render:async()=>{rendered++;throw Error('forbidden render');},review:async()=>{reviewed++;throw Error('forbidden review');}}));
  assert.deepEqual([generated,engineInfo,reviewGenerated,rendered,reviewed],[0,0,0,0,0],kind);
 }
});
test('one fresh review retains authored/Q1/context/repair and old failure; revise/blocked/error cannot repair or retry',async()=>{
 for(const status of ['pass','revise','blocked','error','quota']){
  const f=fixture();assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});let reviews=0,creatorCalls=0;
  const d={...deps(status),generate:async()=>{creatorCalls++;throw Error('forbidden creator');},review:async input=>{reviews++;if(status==='error'||status==='quota')throw Object.assign(Error('review failure'),{kind:status==='quota'?'engine-quota':'native_review_failed'});return report(input,status);}};
  if(status==='pass')assert.equal((await prepareReviewedNativeLesson(job,d)).validation.status,'pass');
  else await assert.rejects(prepareReviewedNativeLesson(job,d));
  assert.equal(reviews,1);assert.equal(creatorCalls,0);const saved=J.getNativeLessonJob(f.bookingId);
  assert.deepEqual(saved.snapshot.authored,f.snapshot.authored);assert.deepEqual(saved.snapshot.brief,f.snapshot.brief);assert.deepEqual(saved.snapshot.reviewRepair,f.snapshot.reviewRepair);assert.deepEqual(saved.snapshot.authoredParent,f.snapshot.authoredParent);assert.deepEqual(saved.snapshot.reviewParentValidation,f.snapshot.reviewParentValidation);
  assert.deepEqual(saved.snapshot.reviewRecheck.previous.validation,f.snapshot.validation);assert.deepEqual(saved.snapshot.reviewRecheck.previous.validationBinding,f.snapshot.validationBinding);
  assert.equal(saved.snapshot.validation.status,['error','quota'].includes(status)?'revise':status);
  await assert.rejects(prepareReviewedNativeLesson(job,d));assert.equal(reviews,1,'same lease cannot spend another review');
  const failed=J.failNativeLessonJob({bookingId:f.bookingId,attempt:4,code:status==='quota'?'engine-quota':'native_review_revise',retryable:true,quota:{reset:new Date(Date.now()+10000).toISOString(),lessonStart:job.snapshot.start}});
  assert.equal(failed.retryAt,null);assert.deepEqual(failed.snapshot.reviewRepair,f.snapshot.reviewRepair);assert.equal((await post(f)).status,409);assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 }
});
test('concurrent POST and preparation invocations spend only one reservation and one review',async()=>{
 const f=fixture(),responses=await Promise.all([post(f),post(f),post(f)]);assert.ok(responses.every(r=>r.status===200));
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);
 let reviews=0;const d={...deps(),review:async input=>{reviews++;await Promise.resolve();return report(input);}};
 const results=await Promise.allSettled([prepareReviewedNativeLesson(job,d),prepareReviewedNativeLesson(job,d)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(reviews,1);
});
test('assignment change during renderer await is fenced before the single paid review',async()=>{
 const f=fixture();assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 await assert.rejects(prepareReviewedNativeLesson(job,{...deps(),render:async()=>{await Promise.resolve();handle().prepare('UPDATE bookings_v2 SET teacher_id=? WHERE id=?').run(owner.teacherId,f.bookingId);return [];},review:async()=>assert.fail('scope changed before review')}));
});
test('historical NULL teacher enrollment assignment is fenced across body and render awaits',async()=>{
 for(const boundary of ['body','render']){
  const f=fixture();handle().prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.bookingId);snapshot(f,s=>s.teacherId=null);
  const change=()=>handle().prepare('UPDATE enrollments SET teacher_id=? WHERE id=?').run(owner.teacherId,f.enrollment.id);
  if(boundary==='body')assert.equal((await post(f,f.body,owner,change)).status,409);
  else{
   assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});
   await assert.rejects(prepareReviewedNativeLesson(job,{...deps(),render:async()=>{change();return [];},review:async()=>assert.fail('changed effective tutor must stop paid review')}));
  }
 }
});
test('review-only revise cannot repair even with an incorrect zero repair counter',async()=>{
 const f=fixture();snapshot(f,s=>s.reviewRepair.count=0);assert.equal((await post(f)).status,200);
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});let creatorCalls=0;await assert.rejects(prepareReviewedNativeLesson(job,{...deps('revise'),generate:async()=>{creatorCalls++;throw Error('forbidden creator');}}),/native_review_revise/);assert.equal(creatorCalls,0);
 assert.equal(J.getNativeLessonJob(f.bookingId).snapshot.reviewRepair.count,0);
});
test('normal worker publishes a fresh pass privately; review failure is durably traced and never automatically retried',async()=>{
 const {nativeLessonWorker}=await import('../../src/lib/server/native-learning/worker.ts');
 for(const status of ['pass','error']){
  const f=fixture();handle().prepare("UPDATE bookings_v2 SET status='cancelled' WHERE id<>?").run(f.bookingId);
  assert.equal((await post(f)).status,200);let publishes=0,registers=0,reviews=0;const logs=[],warn=console.warn;
  const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'synthetic'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test/activities',
   generate:job=>prepareReviewedNativeLesson(job,{...deps(),review:async input=>{reviews++;if(status==='error')throw Object.assign(Error('private upstream'),{kind:'native_review_failed'});return report(input);}}),
   publish:async()=>{publishes++;return {version:1,state:'draft'};},register:async()=>{registers++;}});
  console.warn=(...args)=>logs.push(args.join(' '));try{worker.queue();await worker.settled();}finally{console.warn=warn;}
  const job=J.getNativeLessonJob(f.bookingId);assert.equal(job.attempts,4);assert.equal(job.retryAt,null);assert.equal(reviews,1);
  if(status==='pass'){
   assert.equal(job.state,'review',job.errorCode);assert.equal(job.bundle.studentDelivery,'blocked-owner-review-required');assert.deepEqual([publishes,registers],[1,1]);
   const row=handle().prepare('SELECT approved_at,approved_release_id FROM native_lesson_jobs WHERE id=?').get(job.id);assert.equal(row.approved_at,null);assert.equal(row.approved_release_id,null);
  }else{
   assert.equal(job.state,'failed');assert.equal(job.errorCode,'native_review_failed');assert.deepEqual([publishes,registers],[0,0]);
   assert.ok(logs.some(line=>line.includes('failure-persistence')&&line.includes('persisted')));assert.ok(logs.every(line=>!line.includes('private upstream')));
  }
  assert.deepEqual(job.snapshot.reviewRecheck.previous.validation,f.snapshot.validation);
  assert.equal(J.claimNativeLessonJob({bookingId:f.bookingId}),null);assert.equal((await post(f)).status,409);
 }
});
test('invalid renderer/rules at both review entry and cache mutation during render stop before a paid review',async()=>{
 for(const kind of ['renderer','rules','body','context','sealed']){
  const f=fixture();assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});
  let reviews=0;const d={...deps(),review:async()=>{reviews++;throw Error('forbidden review');}};
  if(kind==='renderer')d.rendererHash='0'.repeat(64);
  if(kind==='rules')d.reviewRulesHash='0'.repeat(64);
  if(['body','context','sealed'].includes(kind))d.render=async()=>{
   if(kind==='sealed')handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?').run(JSON.stringify({pendingPublication:{}}),job.id);
   else snapshot(f,s=>{if(kind==='body')s.authored.bundle.title+='changed';else s.authored.contextHash='0'.repeat(64);});
   return [];
  };
  await assert.rejects(prepareReviewedNativeLesson(job,d));assert.equal(reviews,0,kind);
 }
});
test('uncertain report persistence retains durable reservation and failed binding, traces failure, and cannot spend again',async()=>{
 const f=fixture();assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});const logs=[],warn=console.warn;
 handle().exec(`CREATE TRIGGER reject_recheck_report BEFORE UPDATE OF snapshot ON native_lesson_jobs WHEN NEW.id=${job.id} AND json_extract(NEW.snapshot,'$.validation.status')='pass' BEGIN SELECT RAISE(ABORT,'synthetic persistence failure'); END`);
 console.warn=(...args)=>logs.push(args.join(' '));
 try{await assert.rejects(prepareReviewedNativeLesson(job,deps()));}finally{console.warn=warn;handle().exec('DROP TRIGGER reject_recheck_report');}
 const saved=J.getNativeLessonJob(f.bookingId);assert.ok(saved.snapshot.reviewRecheck.startedAt);assert.deepEqual(saved.snapshot.validationBinding,f.snapshot.validationBinding);
 assert.ok(logs.some(line=>line.includes('saveReport')&&line.includes('failed')));
 await assert.rejects(prepareReviewedNativeLesson(job,{...deps(),review:async()=>assert.fail('uncertain persistence is consumed')}));
});
test('unknown readiness and the exact cached Q1 remain unchanged through review-only preparation',async()=>{
 const f=fixture();snapshot(f,s=>{
  s.brief.readiness='unknown';s.brief.priorKnowledge=null;s.brief.request=null;
  s.brief.questionnaire={source:'family-diagnostic',evidenceHash:hash('synthetic Q1'),context:{goals:'להבין את השטח והאחוזים'},questionnaire:{version:2,source:'fallback',questions:[{id:'q1',text:'איזה נושא תרצו ללמוד?',skillId:null,skillRef:null}]},answers:{q1:'להבין את השטח והאחוזים'}};
 });
 const before=J.getNativeLessonJob(f.bookingId).snapshot;
 assert.equal((await post(f)).status,200);const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const cached=await authorNativeLesson(job,async()=>assert.fail('cached body must not generate'),()=>assert.fail('cached body must not inspect engine'));
 assert.deepEqual(cached,before.authored);assert.equal((await prepareReviewedNativeLesson(job,deps())).validation.status,'pass');
 const after=J.getNativeLessonJob(f.bookingId).snapshot;assert.deepEqual(after.brief,before.brief);assert.equal(after.brief.readiness,'unknown');assert.deepEqual(after.authored,before.authored);
});

test('cross-process duplicate reservations serialize before reading and return the same job',async()=>{
 const {spawn}=await import('node:child_process'),fs=await import('node:fs/promises');
 const {mkdtempSync,existsSync,writeFileSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const f=fixture(),gate=mkdtempSync(join(tmpdir(),'recheck-reserve-'));
 const input={bookingId:f.bookingId,studentId:f.student.id,attempt:3,candidateVersion:f.body.candidateVersion,rendererHash:f.body.rendererHash,effectiveTeacher:f.teacher.id,tutor:owner};
 function child(i){
  const script=`import{handle}from'./src/lib/server/db.ts';import{reserveNativeReviewRecheck}from'./src/lib/server/native-learning/review-recheck.ts';import{writeFileSync,existsSync}from'node:fs';
  const db=handle(),gate=${JSON.stringify(gate)},exec=db.exec.bind(db),prepare=db.prepare.bind(db);let read=false;
  const wait=()=>{const end=Date.now()+5000;while(!existsSync(gate+'/go')){if(Date.now()>end)throw Error('test barrier timeout');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}};
  db.exec=sql=>{if(/^BEGIN/.test(sql))writeFileSync(gate+'/begin-${i}','ready');return exec(sql)};
  db.prepare=sql=>{const stmt=prepare(sql);if(sql.startsWith('SELECT j.* FROM native_lesson_jobs j')){const get=stmt.get.bind(stmt);stmt.get=(...args)=>{const row=get(...args);if(!read){read=true;writeFileSync(gate+'/read-${i}','ready');wait()}return row}}return stmt};
  writeFileSync(gate+'/ready-${i}','ready');const end=Date.now()+5000;while(!existsSync(gate+'/start')){if(Date.now()>end)throw Error('test start timeout');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}
  try{const job=reserveNativeReviewRecheck(${JSON.stringify(input)});console.log(JSON.stringify({id:job.id,state:job.state,attempts:job.attempts,timeout:db.prepare('PRAGMA busy_timeout').get().timeout}))}catch(e){console.log(JSON.stringify({error:e.message}))}`;
  const c=spawn(process.execPath,['--input-type=module','-e',script],{cwd:process.cwd(),env:process.env,stdio:['ignore','pipe','pipe']});let out='',err='';c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);return new Promise(resolve=>c.on('close',code=>resolve({code,out,err})));
 }
 const a=child(1);let b;
 async function until(condition){const end=Date.now()+5000;while(!condition()){if(Date.now()>end)throw Error('parent barrier timeout');await new Promise(r=>setTimeout(r,10))}}
 try{
  // Initialize connections separately; the reservation itself starts concurrently.
  await until(()=>existsSync(join(gate,'ready-1')));b=child(2);
  await until(()=>existsSync(join(gate,'ready-2')));writeFileSync(join(gate,'start'),'start');
  await until(()=>existsSync(join(gate,'begin-1'))&&existsSync(join(gate,'begin-2'))&&(existsSync(join(gate,'read-1'))||existsSync(join(gate,'read-2'))));
  // Deferred callers can both read here; immediate callers serialize before the second read.
  await new Promise(r=>setTimeout(r,100));writeFileSync(join(gate,'go'),'go');
  const results=await Promise.all([a,b]);assert.ok(results.every(r=>r.code===0),JSON.stringify(results));
  const jobs=results.map(r=>JSON.parse(r.out.trim()));assert.ok(jobs.every(j=>j.state==='queued'&&j.attempts===3),JSON.stringify(jobs));
  assert.equal(jobs[0].id,jobs[1].id);assert.ok(jobs.every(j=>j.timeout===0),'connection lock timeout restored');
  assert.equal((await post(f)).status,200);assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored,f.snapshot.authored);
 }finally{writeFileSync(join(gate,'go'),'go');await Promise.all([a,b]);await fs.rm(gate,{recursive:true,force:true});}
});

test('reservation rejection restores the connection lock timeout',async()=>{
 const f=fixture(),db=handle();db.exec('PRAGMA busy_timeout=37');
 try{delete process.env.NATIVE_REVIEW_RECHECK_GRANT;assert.equal((await post(f)).status,409);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,37);assert.equal(J.getNativeLessonJob(f.bookingId).state,'failed');}
 finally{db.exec('PRAGMA busy_timeout=0');}
});
