import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedCoverage, D, G, H, N, Store, DOC, FID, SLIDES, FOLDER, cell, fileManual, handle, lesson, setCell, visible} from './lesson-delivery-fixture.mjs';

test('only the lesson’s student-audience homework Doc and games file are offered',()=>{
 const f=lesson();
 const offered=D.deliverableMaterials(Store.bookingForReport(f.bookingId));
 assert.deepEqual(offered.map(m=>[m.materialId,m.kind]),[[`${f.prefix}-homework`,'homework'],[`${f.prefix}-games-file`,'games']]);
 assert.ok(offered.every(m=>m.title&&!m.title.includes(DOC)&&!m.title.includes(FID)));
 const staff=f.records.Materials.filter(m=>m.audience!=='student').map(m=>m.material_id);
 assert.ok(staff.length,'the fixture has staff rows (the tutor slides)');
 for(const id of staff)assert.throws(()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId:null,materialIds:[id]}),/delivery_selection/);
});

test('flag off: the report saves, the intent is recorded as disabled and nothing becomes student-visible',async()=>{
 delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
 const f=lesson();
 const reportId=fileManual(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(out.status,'disabled');
 assert.equal(f.contextCalls,0,'Google is not even contacted');
 assert.equal(f.sheet.writes.length,0);
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(cell(f.sheet,'Assignments',`${f.prefix}-homework-assignment`,'status'),'draft');
 assert.ok(Store.reportForBooking(f.bookingId));
});

test('flag on: one confirmation authorizes only the selected identities, delivers, and a retry is idempotent',async()=>{
 const f=lesson();
 const reportId=fileManual(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'applied',out.lastError);
 const release=out.releaseId;
 assert.match(release,/^report-/);
 assert.deepEqual(f.sheet.writes.filter(w=>w.key!=='site_status'),[]);
 for(const id of [`${f.prefix}-homework`,`${f.prefix}-games-file`]){
  assert.equal(cell(f.sheet,'Materials',id,'review_status'),'review');
  assert.equal(cell(f.sheet,'Materials',id,'publication_status'),'draft');
 }
 assert.equal(cell(f.sheet,'Materials',`${f.prefix}-slides`,'review_status'),'review','the tutor deck is never touched');
 assert.deepEqual(visible(f),{games:2,homework:1});
 const games=handle().prepare('SELECT count(*) n FROM native_games WHERE booking_id=?').get(f.bookingId).n;
 const writes=f.sheet.writes.length,grants=f.hw.created;

 const again=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context,force:true});
 assert.equal(again.status,'applied');
 assert.equal(f.sheet.writes.length,writes,'no Sheet cell is written twice');
 assert.equal(f.hw.created,grants,'no duplicate homework grant');
 assert.equal(handle().prepare('SELECT count(*) n FROM native_games WHERE booking_id=?').get(f.bookingId).n,games,'no duplicate games');
 assert.equal(handle().prepare('SELECT count(*) n FROM lesson_deliveries WHERE booking_id=?').get(f.bookingId).n,1);
});

test('a failed delivery keeps the saved report and a retry completes it',async()=>{
 const f=lesson();
 const reportId=fileManual(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 f.sheet.failRead=true;
 const failed=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(failed.status,'failed');
 assert.match(failed.lastError,/conflict/);
 assert.ok(Store.reportForBooking(f.bookingId),'the report survives');
 assert.deepEqual(visible(f),{games:0,homework:0});
 const retried=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(retried.status,'applied',retried.lastError);
 assert.equal(retried.attempts,2);
 assert.deepEqual(visible(f),{games:2,homework:1});
});

test('no connected workspace fails before any Sheet write',async()=>{
 const f=lesson();
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-homework`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:async()=>null});
 assert.equal(out.status,'failed');
 assert.match(out.lastError,/workspace_unavailable/);
 assert.equal(f.sheet.writes.length,0);
});

test('Sheet rows that would not deliver, or that the tutor withdrew, fail without writing',async()=>{
 const cases=[
  ['Materials','homework','audience','staff',/material_not_student/],
  ['Materials','homework','content_sha256','b'.repeat(64),/material_fingerprint/],
  ['Materials','homework','publication_status','retired',/material_retired/],
  ['Assignments','homework-assignment','status','cancelled',/assignment_cancelled/],
  ['Materials','games-file','content_sha256','',/material_fingerprint/],
 ];
 for(const [table,suffix,key,value,code] of cases){
  const f=lesson();
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
  setCell(f.sheet,table,`${f.prefix}-${suffix}`,key,value);
  const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
  assert.equal(out.status,'failed',`${key}=${value}`);
  assert.match(out.lastError,code);
  assert.equal(f.sheet.writes.length,0,`${key}=${value} writes nothing`);
  assert.deepEqual(visible(f),{games:0,homework:0});
 }
});

test('a release id the tutor already set is kept',async()=>{
 const f=lesson();
 setCell(f.sheet,'Materials',`${f.prefix}-games-file`,'release_id','tutor-release');
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'applied',out.lastError);
 assert.equal(cell(f.sheet,'Materials',`${f.prefix}-games-file`,'release_id'),'tutor-release');
 assert.equal(G.approvedRelease(`${f.prefix}-games-file`).releaseId,'tutor-release');
 assert.equal(cell(f.sheet,'Materials',`${f.prefix}-homework`,'review_status'),'review','an unselected material stays a draft');
 assert.deepEqual(visible(f),{games:2,homework:0});
});

test('tutor notes, speaker notes and solution keys never reach a student payload',async()=>{
 const f=lesson();
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'applied',out.lastError);
 const payload=JSON.stringify([G.approvedGameLessonsForStudent(f.student.id),
  H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id),D.publicDelivery(out)]);
 for(const secret of ['TUTOR-ONLY-SPEAKER-NOTE','PRIVATE-TUTOR-NOTE','PRIVATE-TOPIC-COMMENT','"solution"','"hints"','"answer"','presenterNotes',SLIDES,FOLDER])
  assert.ok(!payload.includes(secret),`${secret} must not reach the student`);
});

test('the family email names the delivered native homework once delivery applied',async()=>{
 const f=lesson();
 handle().prepare('UPDATE accounts SET is_self=1 WHERE id=?').run(f.account.id);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const applied=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(applied.status,'applied');
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family@example.test',f.account.id);
 let sent=null;
 assert.equal(await N.emailFamilyAfterReport(f.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[D.deliverableMaterials(f.booking).find(m=>m.kind==='homework').title]);

 process.env.NATIVE_STUDENT_DELIVERY_ENABLED='false';
 const off=lesson();
 handle().prepare('UPDATE accounts SET is_self=1 WHERE id=?').run(off.account.id);
 D.recordDeliveryIntent({bookingId:off.bookingId,reportId:fileManual(off.bookingId),materialIds:[`${off.prefix}-homework`]});
 const disabled=await D.deliverLesson(off.bookingId,{context:off.context});
 assert.equal(disabled.status,'disabled');
 assert.equal(off.contextCalls,0);
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family2@example.test',off.account.id);
 assert.equal(await N.emailFamilyAfterReport(off.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[],'an undelivered Doc is not announced');
});

test('a correction without delivery waits for the original homework before claiming the one family email, even after a minute', async t=>{
 const f=lesson();
 handle().prepare('UPDATE accounts SET is_self=1,email=? WHERE id=?').run('correction@example.test',f.account.id);
 const save = extra => Store.fileReport({bookingId:f.bookingId,note:'fixture',entries:[],
  ...confirmedCoverage(f.bookingId),...extra});
 const reportId=save({expectedFiling:0,recordDelivery(reportId){
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 }});
 let resume;
 const paused=new Promise(resolve=>{resume=resolve;});
 let reachedPause;
 const atContext=new Promise(resolve=>{reachedPause=resolve;});
 const delivery=D.deliverLesson(f.bookingId,{
  enabled:()=>true,
  context:async()=>{reachedPause();await paused;return f.context();},
 });
 await atContext;
 const sent=[];
 const mail={send:async message=>{sent.push(message.tasks);return true;}};
 save({expectedFiling:Store.lastReportFiling(reportId)});
 t.mock.timers.enable({apis:['setTimeout']});
 const correction=N.emailFamilyAfterReport(f.bookingId,mail);
 t.mock.timers.tick(60_001);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(sent,[]);
 assert.equal(handle().prepare("SELECT count(*) AS n FROM lesson_reminders WHERE booking_id=?").get(f.bookingId).n,0);
 t.mock.timers.reset();
 resume();
 assert.equal((await delivery).status,'applied');
 const original=N.emailFamilyAfterReport(f.bookingId,mail);
 assert.deepEqual((await Promise.all([original,correction])).sort(),['already-sent','sent']);
 assert.deepEqual(sent,[[D.deliverableMaterials(f.booking).find(m=>m.kind==='homework').title]]);
});

test('a homework URL whose Doc id only starts with the registered one is refused before writing',async()=>{
 const f=lesson();
 setCell(f.sheet,'Materials',`${f.prefix}-homework`,'url',`https://docs.google.com/document/d/${DOC}EXTRA/edit`);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[`${f.prefix}-homework`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');assert.match(out.lastError,/material_mismatch/);assert.equal(f.sheet.writes.length,0);
});

test('declining every material persists the empty selection across corrections', async () => {
 const f=lesson(),reportId=fileManual(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
 assert.deepEqual(D.publicDelivery(D.lessonDelivery(f.bookingId)).materialIds,[]);
 await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(f.contextCalls,0);
});

test('a retry refuses a replaced lesson receipt before writing approvals',async()=>{
 const f=lesson(),reportId=fileManual(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const replacement={...f.receipt,slides:{...f.receipt.slides,id:'differentSlidesA'}};
 handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?').run(JSON.stringify(replacement),f.job.id);
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');
 assert.equal(f.sheet.writes.length,0);
});

test('a previous approved copy cannot satisfy a rejected replacement release',async()=>{
 const f=lesson(),id=f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 const deps={enabled:()=>true,context:f.context};
 assert.equal((await D.deliverLesson(f.bookingId,deps)).status,'applied');
 setCell(f.sheet,'Materials',id,'release_id','edited-release');
 setCell(f.sheet,'Materials',id,'content_sha256','b'.repeat(64));
 const result=await D.deliverLesson(f.bookingId,{...deps,force:true});
 assert.equal(result.status,'failed');
 assert.match(result.lastError,/fingerprint/);
});

test('concurrent retries share a run and a new selection cannot overwrite its outcome',async()=>{
 const f=lesson(),reportId=fileManual(f.bookingId);
 const save=ids=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:ids});
 save([f.prefix+'-homework']);
 let proceed;
 const waiting=new Promise(resolve=>{proceed=resolve;});
 const deps={enabled:()=>true,context:async()=>{await waiting;return f.context();}};
 const first=D.deliverLesson(f.bookingId,deps);
 const retry=D.deliverLesson(f.bookingId,deps);
 assert.throws(()=>save([f.prefix+'-games-file']),{name:'ReportConflict'});
 proceed();
 const results=await Promise.all([first,retry]);
 assert.deepEqual(results[0],results[1]);
 assert.equal(results[0].status,'applied');
 assert.equal(results[0].attempts,1);
 assert.deepEqual(visible(f),{games:0,homework:1});
});

test('filing a report commits its delivery intent together with the note',()=>{
 const f=lesson(), materialId=f.prefix+'-homework';
 function file(interrupt){
  return Store.fileReport({bookingId:f.bookingId,note:'fixture',entries:[],expectedFiling:0,
   ...confirmedCoverage(f.bookingId),recordDelivery(reportId){
    D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[materialId]});
    if(interrupt)throw Error('interrupted');
   }});
 }
 assert.throws(()=>file(true),/interrupted/);
 assert.equal(Store.reportForBooking(f.bookingId),null);
 assert.equal(D.lessonDelivery(f.bookingId),null);
 const id=file(false);
 assert.equal(D.lessonDelivery(f.bookingId).reportId,id);
 assert.deepEqual(D.lessonDelivery(f.bookingId).materials.map(m=>m.materialId),[materialId]);
});

test('an all-untaught report cannot deliver the full lesson practice', async () => {
 const f = lesson();
 const reportId = Store.fileReport({bookingId:f.bookingId,note:null,entries:[],expectedFiling:0,...confirmedCoverage(f.bookingId,[])});
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework',f.prefix+'-games-file']});
 const result = await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(result.lastError,'practice_coverage_mismatch');
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(f.contextCalls,0);
});

test('an edited Doc needs fresh coverage review even at the first report', async () => {
 const f = lesson();
 const reportId = fileManual(f.bookingId);
 f.hw.approval = {...f.hw.approval,revision:'changed',contentHash:'c'.repeat(64)};
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework'],homeworkApproval:f.hw.approval});
 const result=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(result.lastError,'practice_native_review_required');
 assert.equal(f.contextCalls,0);
 assert.equal(visible(f).homework,0);
});
