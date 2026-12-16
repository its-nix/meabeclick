import '../isolate-lesson-data.mjs';
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {commitNativePreparation} from '../../src/lib/server/native-learning/persistence.ts';
import {bindNativePreparation} from '../../src/lib/server/native-learning/context.ts';
import {authorNativeLesson} from '../../src/lib/server/native-learning/authoring.ts';
import {prepareReviewedNativeLesson} from '../../src/lib/server/native-learning/preparation-review.ts';
import {nativeReviewRules} from '../../src/lib/learning/deck/review-rules.ts';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
import * as E from '../../src/lib/server/entities.ts';
import {afterCommit,handle} from '../../src/lib/server/db.ts';
import * as J from '../../src/lib/server/native-learning/jobs.ts';

process.env.CODEX_HOME=process.env.DATA_DIR+'/inert-codex-home';
process.env.CODEX_BIN='/nonexistent/inert-codex';
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0'; // Exercise the write locks after pickup.
const db=handle(),children=[];
afterEach(async()=>{db.exec('PRAGMA busy_timeout=0');for(const child of children.splice(0)){if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}}});
let serial=0;
function fixture(review=false){
 const code='lock-'+(++serial),account=E.createAccount({name:'Synthetic',credential:code}),student=E.createStudent({code,name:'Synthetic',accountId:account.id,credential:code});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'3 יחידות',teacherId:null});
 const start=Date.now()+serial*7200000,bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:new Date(start).toISOString(),end:new Date(start+5400000).toISOString(),durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 if(review){bindNativePreparation({bookingId,studentId:student.id,request:'להבין את השטח והאחוזים',priorKnowledge:'מבין ממוצע ומתקשה באחוזים'});return J.claimNativeLessonJob({bookingId});}
 db.prepare(`UPDATE native_lesson_jobs SET state='preparing',attempts=4,lease_until=?,snapshot=json_set(snapshot,'$.authored',json(?),'$.validation',json(?),'$.reviewRecheck',json(?)) WHERE booking_id=?`)
 .run(new Date(Date.now()+60000).toISOString(),JSON.stringify({version:'candidate',contextHash:'context'}),JSON.stringify({status:'revise'}),JSON.stringify({startedAt:'consumed',previous:{validation:{status:'revise'}}}),bookingId);
 return J.getNativeLessonJob(bookingId);
}
async function lock(ms,kind='reader',changeContextFor=null,change='brief'){
 const statements={snapshotStart:"UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.start','2099-01-01T09:00:00.000Z') WHERE booking_id=?",snapshotStudent:"UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.studentId',0) WHERE booking_id=?",assigned:"INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature) VALUES('synthetic','synthetic', ?, 'inert','inert')",lease:"UPDATE native_lesson_jobs SET lease_until='2000-01-01' WHERE booking_id=?",attempt:"UPDATE native_lesson_jobs SET attempts=attempts+1 WHERE booking_id=?",cancel:"UPDATE bookings_v2 SET status='cancelled' WHERE id=?",reassign:"UPDATE bookings_v2 SET teacher_id=(SELECT MAX(id) FROM teachers) WHERE id=?",marker:"UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.reviewRecheck',json('{\"startedAt\":\"consumed\"}')) WHERE booking_id=?",brief:"UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.request','changed after context check') WHERE booking_id=?",start:"UPDATE bookings_v2 SET start='2099-01-01T09:00:00.000Z' WHERE id=?",approved:"UPDATE native_lesson_jobs SET approved_at='2026-12-01T00:00:00.000Z' WHERE booking_id=?",authored:"UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored.contextHash','changed-generation-context') WHERE booking_id=?",effectiveTeacher:"UPDATE enrollments SET teacher_id=(SELECT id FROM teachers WHERE role='owner' LIMIT 1) WHERE id=(SELECT enrollment_id FROM bookings_v2 WHERE id=?)"};
 const child=spawn(process.execPath,['--input-type=module','-e',`
 import {DatabaseSync} from 'node:sqlite';
 const db=new DatabaseSync(process.env.DB_PATH,{readOnly:${kind==='reader'}});
 db.exec('PRAGMA busy_timeout=5000');db.exec(${JSON.stringify(kind==='reader'?'BEGIN':'BEGIN IMMEDIATE')});
 db.prepare('SELECT * FROM native_lesson_jobs').all();
 ${changeContextFor===null?'':`db.prepare(${JSON.stringify(statements[change])}).run(${changeContextFor});`}
 ${change==='snapshotStart'?`db.prepare("UPDATE bookings_v2 SET start='2099-01-01T09:00:00.000Z' WHERE id=?").run(${changeContextFor});`:''}
 process.stdout.write('locked\\n');
 setTimeout(()=>{db.exec('${changeContextFor===null?'ROLLBACK':'COMMIT'}');db.close();},${ms});
 `],{env:process.env,stdio:['ignore','pipe','pipe']});children.push(child);
 await once(child.stdout,'data');return child;
}
function external(bookingId){
 const result=spawnSync(process.execPath,['--input-type=module','-e',`import{DatabaseSync}from'node:sqlite';const db=new DatabaseSync(process.env.DB_PATH,{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log(JSON.stringify(db.prepare('SELECT * FROM native_lesson_jobs WHERE booking_id=?').get(${bookingId})));`],{encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);
}
const fail=job=>J.failNativeLessonJob({bookingId:job.bookingId,attempt:4,code:'native_preparation_failed',retryable:true});

test('failure persistence must throw on reader-held COMMIT, never return an uncommitted RETURNING row',async()=>{
 const job=fixture(),before=external(job.bookingId);db.exec('PRAGMA busy_timeout=13');await lock(4500);
 const started=Date.now();assert.throws(()=>fail(job),e=>e.errcode===5);
 assert.ok(Date.now()-started>=1800,'bounded wait before giving up');
 assert.ok(Date.now()-started<3500,'no unlimited lock wait');
 assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,13);
 assert.deepEqual(external(job.bookingId),before,'rollback preserves consumed marker, cache and old report');
});
test('failure persistence waits for a short cross-process reader and returns only externally visible committed state',async()=>{
 const job=fixture();db.exec('PRAGMA busy_timeout=17');await lock(150);
 const result=fail(job);assert.equal(result.state,'failed');
 const row=external(job.bookingId);assert.equal(row.state,'failed');assert.equal(row.retry_at,null);assert.equal(row.lease_until,null);
 assert.deepEqual(JSON.parse(row.snapshot),job.snapshot);
 assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,17);db.exec('PRAGMA busy_timeout=0');
});
test('review-only quota scheduling is retained without entering the ordinary queue',()=>{
 const job=fixture(),reset=new Date(Date.now()+60_000).toISOString();
 const failed=J.failNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,code:'engine-quota',
  quota:{reset,lessonStart:job.snapshot.start}});
 assert.equal(failed.retryAt,reset);
 assert.equal(external(job.bookingId).retry_failures,0);
 db.prepare("UPDATE native_lesson_jobs SET retry_at='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(job.bookingId);
 assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}),null);
});
test('failure persistence also bounds writer contention and restores timeout after BEGIN failure',async()=>{
 const job=fixture(),before=external(job.bookingId);db.exec('PRAGMA busy_timeout=13');await lock(4500,'writer');
 assert.throws(()=>fail(job),e=>e.errcode===5);
 assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,13);
 assert.deepEqual(external(job.bookingId),before);
});
test('failure persistence cannot claim commit inside somebody else\'s open transaction',()=>{
 const job=fixture();db.exec('BEGIN');
 try{assert.throws(()=>fail(job),/transaction/);assert.equal(db.isTransaction,true);}finally{db.exec('ROLLBACK');}
 assert.equal(external(job.bookingId).state,'preparing');
});

test('bounded transaction preserves the exact primary error and rolls back writes',()=>{
 const job=fixture(),before=external(job.bookingId),error=Object.assign(Error('synthetic primary'),{errcode:1811});
 assert.throws(()=>commitNativePreparation(()=>{db.prepare("UPDATE native_lesson_jobs SET error_code='temporary' WHERE id=?").run(job.id);throw error;}),e=>e===error);
 assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,0);assert.deepEqual(external(job.bookingId),before);
});
const hash=value=>createHash('sha256').update(value).digest('hex');
test('actual report save waits for a reader and commits the exact binding before returning; long lock rolls it back',async()=>{
 for(const ms of [150,4500,'context']){
  const job=fixture(true);
  const candidate=await authorNativeLesson(job,async()=>visualDeckFixture(),()=>({model:'synthetic',cliVersion:'fixture'}));
  const before=external(job.bookingId);let calls=0,newReport;
  const deps={generate:async()=>assert.fail('cached candidate only'),render:async()=>[{name:'image.png',path:'/unused',sha256:hash('image')}],review:async input=>{
   calls++;newReport={version:1,status:'pass',model:input.model,provider:'openai',session:'fresh',contentHash:candidate.version,rulesHash:hash(nativeReviewRules()),evidenceHash:hash('evidence'),findings:[],checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true])),reviewedImages:['image.png']};
   if(ms==='context')await lock(150,'writer',job.bookingId);else await lock(ms);return newReport;
  }};
  if(ms===150){
   const result=await prepareReviewedNativeLesson(job,deps);assert.deepEqual(result.validation,newReport);
   const snapshot=JSON.parse(external(job.bookingId).snapshot);assert.deepEqual(snapshot.validation,newReport);
   assert.equal(snapshot.validationBinding.contentHash,candidate.version);assert.equal(snapshot.validationBinding.evidenceHash,newReport.evidenceHash);
  }else if(ms==='context'){
   await assert.rejects(prepareReviewedNativeLesson(job,deps),/paused/);
   const snapshot=JSON.parse(external(job.bookingId).snapshot);assert.equal(snapshot.validation,undefined);assert.deepEqual(snapshot.authored,JSON.parse(before.snapshot).authored);assert.equal(snapshot.brief.request,'changed after context check');
  }else{
   await assert.rejects(prepareReviewedNativeLesson(job,deps),e=>e.errcode===5);
   assert.deepEqual(external(job.bookingId),before);
  }
  assert.equal(calls,1);assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,0);
  for(const child of children.splice(0)){if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}}
 }
});

test('runtime control: implicit run detects BUSY, Node 22 get can return a row whose implicit commit failed',async()=>{
 const job=fixture(),before=external(job.bookingId);await lock(4500);
 assert.throws(()=>db.prepare("UPDATE native_lesson_jobs SET error_code='report' WHERE id=?").run(job.id),e=>e.errcode===5);
 assert.equal(db.isTransaction,false);
 const statement=db.prepare("UPDATE native_lesson_jobs SET state='failed' WHERE id=? RETURNING *");
 if(process.versions.node.startsWith('22.'))assert.equal(statement.get(job.id).state,'failed');
 else assert.throws(()=>statement.get(job.id),e=>e.errcode===5);
 assert.equal(db.isTransaction,false);
 assert.equal(J.getNativeLessonJob(job.bookingId).state,'preparing');
 assert.deepEqual(external(job.bookingId),before);
 assert.throws(()=>statement.all(job.id),e=>e.errcode===5,'all steps to DONE and surfaces the commit failure');
 assert.deepEqual(external(job.bookingId),before);
});

test('long-lived read-only get/all polling without BEGIN or iterate does not itself retain a lock',async()=>{
 const job=fixture();
 const child=spawn(process.execPath,['--input-type=module','-e',`import{DatabaseSync}from'node:sqlite';const db=new DatabaseSync(process.env.DB_PATH,{readOnly:true});db.exec('PRAGMA busy_timeout=5000');function poll(){db.prepare('SELECT * FROM native_lesson_jobs WHERE booking_id=?').get(${job.bookingId});db.prepare('SELECT * FROM native_lesson_jobs').all();process.stdout.write(JSON.stringify({isTransaction:db.isTransaction})+'\\n');}poll();setInterval(poll,250);`],{env:process.env,stdio:['ignore','pipe','pipe']});children.push(child);
 const [first]=await once(child.stdout,'data');assert.match(first.toString(),/"isTransaction":false/);
 for(let i=0;i<3;i++){
  await new Promise(resolve=>setTimeout(resolve,260));
  commitNativePreparation(()=>db.prepare('UPDATE native_lesson_jobs SET error_code=? WHERE id=?').run('poll-'+i,job.id));
  assert.equal(external(job.bookingId).error_code,'poll-'+i);
 }
});


test('ordinary report save rechecks booking, approvals, authored identity and effective tutor after the write-lock wait',async()=>{
 for(const change of ['start','approved','authored','effectiveTeacher','lease','attempt','cancel','reassign','marker','assigned','snapshotStart','snapshotStudent']){
  const job=fixture(true);
  if(change==='reassign')E.createTeacher({name:'Synthetic reassignment'});
  if(change==='effectiveTeacher'){job.snapshot.teacherId=null;db.prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(job.bookingId);db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(job.snapshot),job.id);}
  const candidate=await authorNativeLesson(job,async()=>visualDeckFixture(),()=>({model:'synthetic',cliVersion:'fixture'}));let calls=0;
  const deps={generate:async()=>assert.fail('cached only'),render:async()=>[{name:'image.png',path:'/unused',sha256:hash('image')}],review:async input=>{
   calls++;await lock(150,'writer',job.bookingId,change);
   return {version:1,status:'pass',model:input.model,provider:'openai',session:'fresh',contentHash:candidate.version,rulesHash:hash(nativeReviewRules()),evidenceHash:hash('evidence'),findings:[],checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true])),reviewedImages:['image.png']};
  }};
  await assert.rejects(prepareReviewedNativeLesson(job,deps),/paused|native_review_invalid/,change);
  const snapshot=JSON.parse(external(job.bookingId).snapshot);assert.equal(snapshot.validation,undefined,change);assert.equal(snapshot.validationBinding,undefined,change);assert.equal(calls,1);
  assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,0);
 }
});

test('automatic SQLite rollback plus a broken rollback logger preserve the primary error',()=>{
 const job=fixture(),warn=console.error;
 db.exec(`CREATE TEMP TRIGGER force_primary_rollback BEFORE UPDATE ON native_lesson_jobs WHEN NEW.id=${job.id} BEGIN SELECT RAISE(ROLLBACK,'primary-rollback'); END`);
 console.error=()=>{throw Error('logger-error');};
 try{assert.throws(()=>commitNativePreparation(()=>db.prepare("UPDATE native_lesson_jobs SET error_code='temporary' WHERE id=?").run(job.id)),e=>e.errcode===1811&&e.message==='primary-rollback');}
 finally{console.error=warn;db.exec('DROP TRIGGER force_primary_rollback');}
 assert.equal(db.isTransaction,false);assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout,0);
 assert.equal(commitNativePreparation(()=>17),17);
});


test('commit callbacks run after durable success and are discarded on COMMIT failure',async()=>{
 const job=fixture();let called=0;
 commitNativePreparation(()=>{
  db.prepare("UPDATE native_lesson_jobs SET error_code='committed' WHERE id=?").run(job.id);
  afterCommit(()=>{assert.equal(db.isTransaction,false);assert.equal(external(job.bookingId).error_code,'committed');called++;});
 });
 assert.equal(called,1);
 const reader=await lock(4500);
 assert.throws(()=>commitNativePreparation(()=>{
  db.prepare("UPDATE native_lesson_jobs SET error_code='rolled-back' WHERE id=?").run(job.id);
  afterCommit(()=>called++);
 }),e=>e.errcode===5);
 assert.equal(called,1);
 assert.equal(external(job.bookingId).error_code,'committed');
 const exited=once(reader,'exit');reader.kill();await exited;
 commitNativePreparation(()=>afterCommit(()=>called++));assert.equal(called,2);
});

test('consumed review-only attempt four is inert at ordinary claim, author and review entry',async()=>{
 const job=fixture(),before=external(job.bookingId);
 const never=()=>assert.fail('no generation, discovery, render or review permitted');
 await assert.rejects(authorNativeLesson(job,never,never),/paused/);
 await assert.rejects(prepareReviewedNativeLesson(job,{generate:never,render:never,review:never}),/paused/);
 assert.deepEqual(external(job.bookingId),before);
 db.prepare("UPDATE native_lesson_jobs SET state='queued' WHERE id=?").run(job.id);
 const queued=external(job.bookingId);
 assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}),null);
 assert.deepEqual(external(job.bookingId),queued);
 db.prepare("UPDATE native_lesson_jobs SET state='preparing',lease_until='2000-01-01' WHERE id=?").run(job.id);
 const expired=external(job.bookingId);
 assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}),null);
 assert.deepEqual(external(job.bookingId),expired);
});
