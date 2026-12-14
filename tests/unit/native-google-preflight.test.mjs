import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'native-preflight-')),'db.sqlite');
process.env.NATIVE_PREP_HORIZON_HOURS=String(24*365*30); // fixtures book years ahead
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0';
const E=await import('../../src/lib/server/entities.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const C=await import('../../src/lib/server/native-learning/context.ts');
const {nativeLessonWorker}=await import('../../src/lib/server/native-learning/worker.ts');
const {verifyCentralAccess,CentralDriveError}=await import('../../src/lib/server/central-drive/api.ts');

let serial=0;
function booking(){
 serial++;
 const account=E.createAccount({name:'Synthetic',credential:`preflight-${serial}`});
 const student=E.createStudent({code:`preflight-${serial}`,name:'Synthetic student',accountId:account.id,credential:`preflight-${serial}`});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה ח',teacherId:null});
 const start=Date.UTC(2029,1,serial,10);
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:new Date(start).toISOString(),end:new Date(start+45*60000).toISOString(),durationMin:45});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 C.bindNativePreparation({bookingId,studentId:student.id,request:'משוואות ממעלה ראשונה',priorKnowledge:'מתקשה בפתיחת סוגריים'});
 return bookingId;
}
const access={assertCurrent(){},epoch:'synthetic',config:{},credentials:{clientId:'synthetic-client',clientSecret:'synthetic-secret',refreshToken:'synthetic-refresh'}};
const worker=overrides=>nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'synthetic-archive',indexId:'native-index-id'}),access:()=>access,
 generate:async()=>{throw Error('must not generate');},publish:async()=>{throw Error('must not publish');},register:async()=>{},
 activityBaseUrl:()=>'https://example.test/app/native-review-activities',...overrides});

test('a dead Google grant fails the job before any lesson is generated',async()=>{
 const bookingId=booking();let generated=0;
 const w=worker({verifyAccess:async()=>{throw new CentralDriveError('authorization');},generate:async()=>{generated++;throw Error('must not generate');}});
 w.queue();await w.settled();
 const job=J.getNativeLessonJob(bookingId);
 assert.equal(generated,0);
 assert.equal(job.state,'failed');
 assert.equal(job.errorCode,'authorization');
 assert.equal(job.retryAt,null);
});

test('a transient failure of the grant check stays retryable',async()=>{
 const bookingId=booking();
 const w=worker({verifyAccess:async()=>{throw new CentralDriveError('google');}});
 w.queue();await w.settled();
 const job=J.getNativeLessonJob(bookingId);
 assert.equal(job.errorCode,'native_preparation_failed');
 assert.ok(job.retryAt);
});

test('a grant check stopped by a consent or ownership change pauses the job without generating',async()=>{
 const bookingId=booking();let generated=0;
 const w=worker({verifyAccess:async()=>{throw Error('paused');},generate:async()=>{generated++;throw Error('must not generate');}});
 w.queue();await w.settled();
 assert.equal(generated,0);
 assert.equal(J.getNativeLessonJob(bookingId).errorCode,'paused');
});

test('a lesson that failed on authorization after it was authored can resume from the saved draft',()=>{
 const job={state:'failed',retryAt:null,errorCode:'authorization',snapshot:{...J.getNativeLessonJob(booking()).snapshot,authored:{version:'a'.repeat(64)}}};
 assert.equal(C.nativePreparationCanRetry(job),true);
 assert.equal(C.nativePreparationCanRetry({...job,snapshot:{...job.snapshot,authored:undefined}}),false);
});

test('the grant check maps Google answers without echoing them',async()=>{
 const answer=(status,body)=>async()=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
 await verifyCentralAccess(access,answer(200,{access_token:'synthetic-token',expires_in:3600}));
 for(const [status,code] of [[400,'authorization'],[401,'authorization'],[503,'google']]){
  await assert.rejects(verifyCentralAccess(access,answer(status,{error:'invalid_grant',error_description:'PRIVATE_PROVIDER_BODY'})),e=>e instanceof CentralDriveError&&e.code===code&&!/PRIVATE_PROVIDER_BODY/.test(e.message));
 }
 await assert.rejects(verifyCentralAccess(access,async()=>{throw TypeError('fetch failed');}),e=>e instanceof CentralDriveError&&e.code==='google');
 await assert.rejects(verifyCentralAccess({...access,assertCurrent(){throw Error('paused');}},answer(200,{access_token:'x'})),/paused/);
 const stopped=new AbortController();stopped.abort(Error('native_lease_timeout'));
 await assert.rejects(verifyCentralAccess({...access,signal:stopped.signal},async(_input,init)=>{init.signal.throwIfAborted();return new Response('{}');}),e=>!(e instanceof CentralDriveError)&&/native_lease_timeout/.test(e.message));
});
