// One tutor confirmation: the report is saved, then the lesson's existing
// student-audience materials are authorized by identity and delivered by the
// same approval sync the timer runs. These pin the owner gate (flag off →
// nothing visible), read/write races, idempotent retry, and that a failed
// delivery never takes the saved report with it.
import {beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'lesson-delivery-')),'db.sqlite');
beforeEach(() => { process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'true'; });

const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const G=await import('../../src/lib/server/native-learning/games.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const S=await import('../../src/lib/server/native-learning/approval-sync.ts');
const H=await import('../../src/lib/server/native-learning/homework-share.ts');
const D=await import('../../src/lib/server/native-learning/delivery.ts');
const Store=await import('../../src/lib/server/reports/store.ts');
const N=await import('../../src/lib/server/notices.ts');
const W=await import('../../src/lib/learning/workspace.ts');
const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');

const sha=t=>createHash('sha256').update(t).digest('hex');
const FID='gamesFileAAAA1',DOC='homeworkDocAAAA',SLIDES='tutorSlidesAAAA',FOLDER='reviewFolderAAA';
let serial=0;

/** A finished lesson with a native draft in review and its Sheet rows, exactly as the worker registers them. */
function lesson(suffix=''){
 const doc=DOC+suffix, fid=FID+suffix;
 serial++;
 const account=E.createAccount({name:'Parent',credential:'d'});
 const student=E.createStudent({code:`delivery-${serial}`,name:'Learner',accountId:account.id,credential:'d'});

 const bookingId=E.reserveBooking({studentId:student.id,start:new Date(Date.UTC(2026,2,serial,10)).toISOString(),end:new Date(Date.UTC(2026,2,serial,11,30)).toISOString(),durationMin:90});
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id});
 const booking=handle().prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
 const bundle=visualDeckFixture();
 bundle.slides[0].presenterNotes.explanation='TUTOR-ONLY-SPEAKER-NOTE';
 const version=sha(JSON.stringify(bundle));
 const receipt={version:1,state:'draft',sourceHash:'a'.repeat(64),reviewFolderId:FOLDER,
  slides:{id:SLIDES,url:`https://docs.google.com/presentation/d/${SLIDES}/edit`,mimeType:'x'},notesLocation:'slides',
  homework:{id:doc,url:`https://docs.google.com/document/d/${doc}/edit`,mimeType:'x'},activities:[],
  provenance:{kind:'k',bundleVersion:version,sourceIds:[]}};
 const snapshot={...job.snapshot,authored:{version,bundle}};
 handle().prepare("UPDATE native_lesson_jobs SET state='review',snapshot=?,bundle=? WHERE id=?").run(JSON.stringify(snapshot),JSON.stringify(receipt),job.id);
 const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${bookingId}`));
 const records=R.nativeDraftRecords(J.getNativeLessonJob(bookingId),receipt,'Learner',undefined,{id:fid,url:`https://drive.google.com/file/d/${fid}/view`,sha256:sha(text)});
 const sheet=sheetDouble(records);
 const drive={read:async id=>{if(id!==fid)throw Error('missing');return {revisionId:'rev1',text};}};
 const hw=homeworkApi();
 const workspace='fixture-'+bookingId, effective=D.reportApprovalSheet(sheet,workspace);
 const sync=async()=>({...await S.syncNativeGameApprovals({sheet:effective,drive}),homework:await H.syncHomeworkShares({sheet:effective,api:hw})});
 let contextCalls=0;
 const context=async()=>{contextCalls++;return {workspace,sheet,sync};};
 return {student,account,booking,bookingId,job,receipt,records,sheet,hw,drive,sync,context,get contextCalls(){return contextCalls;},prefix:`native-${job.id}`};
}

function sheetDouble(records){
 const grids={};
 for(const [name,columns] of Object.entries(W.workspaceTables)){
  const cols=name==='Materials'?[...columns,...W.workspaceSiteColumns.Materials]:columns;
  grids[name]=[cols.map(W.workspaceHeader),...(records[name]??[]).map(r=>cols.map(c=>r[c.key]??''))];
 }
 const sheet={grids,revision:'rev-1',writes:[],
  read:async()=>{
   if(sheet.failRead){sheet.failRead=false;throw Error('conflict');}
   const result={revision:sheet.revision,grids:structuredClone(sheet.grids)};
   sheet.afterRead?.();return result;
  },
  update:async(cells,revision)=>{
   if(revision!==sheet.revision)throw Error('conflict');
   for(const c of cells){
    S.assertWritableCells([c]);
    sheet.writes.push(c);
    setCell(sheet,c.table,c.materialId,c.key,c.value);
   }
   sheet.revision=`rev-${Number(sheet.revision.slice(4))+1}`;
  }};
 return sheet;
}
const cell=(sheet,table,id,key)=>{const g=sheet.grids[table],k=g[0].findIndex(h=>String(h).endsWith(`[${key}]`)),i=g[0].findIndex(h=>String(h).endsWith(table==='Materials'?'[material_id]':'[assignment_id]'));return g.find(r=>r[i]===id)?.[k];};
const setCell=(sheet,table,id,key,value)=>{const g=sheet.grids[table],k=g[0].findIndex(h=>String(h).endsWith(`[${key}]`)),i=g[0].findIndex(h=>String(h).endsWith(table==='Materials'?'[material_id]':'[assignment_id]'));g.find(r=>r[i]===id)[k]=value;};

function homeworkApi(){
 const api={created:0,async place(){return 'studentFolderAAA';},async restrictSharing(){},
  async ensure(doc,parent,grantee,role,prior,checkCurrent,beforeWrite){
   if(prior?.permissionId&&prior.role===role)return {created:false,permissionId:prior.permissionId};
   await checkCurrent();beforeWrite();api.created++;return {created:true,permissionId:`perm-${api.created}`};
  },
  async revoke(){return true;},async verifyDelivery(){return null;}};
 return api;
}
const fileManual=bookingId=>Store.fileReport({bookingId,note:'PRIVATE-TUTOR-NOTE',entries:[],expectedFiling:0,
 coverage:{source:'manual',topics:[{title:'נושא',covered:true,comment:'PRIVATE-TOPIC-COMMENT'}]}});
const visible=f=>({games:G.approvedGamesForStudent(f.student.id,f.bookingId).length,
 homework:H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id).length});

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
 await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family@example.test',f.account.id);
 let sent=null;
 assert.equal(await N.emailFamilyAfterReport(f.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[D.deliverableMaterials(f.booking).find(m=>m.kind==='homework').title]);

 const off=lesson();
 D.recordDeliveryIntent({bookingId:off.bookingId,reportId:fileManual(off.bookingId),materialIds:[`${off.prefix}-homework`]});
 await D.deliverLesson(off.bookingId,{context:off.context});
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family2@example.test',off.account.id);
 assert.equal(await N.emailFamilyAfterReport(off.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[],'an undelivered Doc is not announced');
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

test('row movement after each final Sheet read cannot redirect a report confirmation',async()=>{
 const chosen=lesson('Chosen'),other=lesson('Other');
 for(const table of ['Students','Lessons','Materials','Assignments']){
  chosen.sheet.grids[table].push(...structuredClone(other.sheet.grids[table].slice(1)));
 }
 const select=suffix=>chosen.prefix+'-'+suffix;
 D.recordDeliveryIntent({bookingId:chosen.bookingId,reportId:fileManual(chosen.bookingId),materialIds:[select('games-file'),select('homework')]});
 let reads=0;
 chosen.sheet.afterRead=()=>{
  // read() has already cloned the response. Change which identities occupy the
  // positions it returned, including on the last read before reconciliation/grant.
  for(const table of ['Materials','Assignments']){
   const rows=chosen.sheet.grids[table];
   rows.splice(1,rows.length-1,...rows.slice(1).reverse());
  }
  reads++;
 };
 const delivered=await D.deliverLesson(chosen.bookingId,{enabled:()=>true,context:chosen.context});
 assert.equal(delivered.status,'applied',delivered.lastError);
 assert.ok(reads>=3,'reorder occurs at initial binding and again at the actual game and homework reads');
 assert.deepEqual(visible(chosen),{games:2,homework:1});
 assert.deepEqual(visible(other),{games:0,homework:0});
 for(const f of [chosen,other]){
  for(const suffix of ['games-file','homework'])assert.equal(cell(chosen.sheet,'Materials',f.prefix+'-'+suffix,'review_status'),'review');
  for(const suffix of ['games-assignment','homework-assignment'])assert.equal(cell(chosen.sheet,'Assignments',f.prefix+'-'+suffix,'status'),'draft');
 }
 assert.ok(chosen.sheet.writes.every(w=>w.key==='site_status'&&w.materialId.startsWith(chosen.prefix+'-')));
});

async function familyTasks(f){
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run(`receiver-${f.account.id}@example.test`,f.account.id);
 let tasks;
 assert.equal(await N.emailFamilyAfterReport(f.bookingId,{send:async email=>{tasks=email.tasks;return true;}}),'sent');
 return tasks;
}
function familyGoogleAccess(f){
 const insert=handle().prepare('INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES(?,?,?,?,?)');
 for(const [kind,id] of [['student',f.student.id],['account',f.account.id]]){
  insert.run('fixture-'+kind+id,kind,id,kind+id+'@example.test',new Date().toISOString());
 }
}
test('a family notice includes directly Sheet-approved homework without a report delivery title',async()=>{
 delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 setCell(f.sheet,'Materials',id,'review_status','approved');setCell(f.sheet,'Materials',id,'publication_status','published');
 setCell(f.sheet,'Materials',id,'release_id','manual');setCell(f.sheet,'Materials',id,'title','Manual worksheet');
 setCell(f.sheet,'Assignments',id+'-assignment','status','assigned');
 await f.sync();
 assert.deepEqual(await familyTasks(f),['Manual worksheet']);
});
test('a family notice names the accessible homework when games in the same report fail',async()=>{
 const f=lesson();familyGoogleAccess(f);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.prefix+'-games-file',f.prefix+'-homework']});
 f.drive.read=async()=>{throw Error('games temporarily unavailable');};
 const delivery=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(delivery.status,'failed');assert.deepEqual(visible(f),{games:0,homework:1});
 assert.deepEqual(await familyTasks(f),[delivery.materials.find(m=>m.kind==='homework').title]);
});
test('withdrawal hides the homework from a family notice despite its historical applied receipt',async()=>{
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 assert.equal((await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context})).status,'applied');
 assert.deepEqual(visible(f),{games:0,homework:1});
 setCell(f.sheet,'Assignments',id+'-assignment','status','cancelled');await f.sync();
 setCell(f.sheet,'Assignments',id+'-assignment','status','draft');await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(D.lessonDelivery(f.bookingId).status,'applied');
 assert.deepEqual(await familyTasks(f),[]);
});

test('a grant cannot follow an assignment rebound to another learner after the confirmation read',async()=>{
 const f=lesson(),other=lesson('Replacement'),id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 f.sheet.afterRead=()=>{
  delete f.sheet.afterRead;
  setCell(f.sheet,'Assignments',id+'-assignment','student_id','student-'+other.student.id);
  setCell(f.sheet,'Assignments',id+'-assignment','lesson_id','booking-'+other.bookingId);
 };
 const result=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(result.status,'failed');assert.equal(f.hw.created,0);
 assert.deepEqual(visible(f),{games:0,homework:0});assert.deepEqual(visible(other),{games:0,homework:0});
});

test('titles from a previous receipt cannot rename currently accessible homework',async()=>{
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 assert.equal((await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context})).status,'applied');
 handle().prepare('UPDATE lesson_deliveries SET release_id=? WHERE booking_id=?').run('stale-report',f.bookingId);
 const row=handle().prepare('SELECT h.task FROM homework h JOIN native_homework_delivery d ON d.homework_id=h.id WHERE d.material_id=?').get(id);
 assert.notEqual(row.task,D.lessonDelivery(f.bookingId).materials[0].title);
 assert.deepEqual(await familyTasks(f),[row.task]);
});

test('the owner gate is checked again after the Sheet read before persisting authorization',async()=>{
 const f=lesson();let enabled=true;
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.prefix+'-homework']});
 f.sheet.afterRead=()=>{enabled=false;};
 const result=await D.deliverLesson(f.bookingId,{enabled:()=>enabled,context:f.context});
 assert.equal(result.status,'disabled');
 assert.equal(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).n,0);
 assert.deepEqual(visible(f),{games:0,homework:0});
});

test('timer after restart cannot consume persisted report grants with the owner gate off', async () => {
 const f = lesson();
 const homework = f.prefix+'-homework';
 const games = f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId, reportId:fileManual(f.bookingId), materialIds:[homework,games]});
 const failed = await D.deliverLesson(f.bookingId, {context:async () => ({
  ...await f.context(), sync:async () => { throw Error('drive_unavailable'); },
 })});
 assert.equal(failed.status,'failed');
 assert.equal(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=? AND revoked=0').get(f.bookingId).n,2);

 process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'false';
 await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(f.hw.created,0);

 // A withdrawal observed while disabled must still take effect when delivery resumes.
 setCell(f.sheet,'Assignments',homework+'-assignment','status','cancelled');
 await f.sync();
 setCell(f.sheet,'Assignments',homework+'-assignment','status','draft');
 process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'true';
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:0});
});

test('correcting a failed delivery cancels pending grants and preserves individually delivered materials', async t => {
 for (const partial of [false,true]) await t.test(partial?'homework already delivered':'nothing delivered',async()=>{
  const f=lesson(), reportId=fileManual(f.bookingId);
  const save=materialIds=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds});
  const homework=f.prefix+'-homework', games=f.prefix+'-games-file';
  save([homework,games]);
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({
   ...await f.context(),sync:async()=>{
    if(partial) await H.syncHomeworkShares({sheet:D.reportApprovalSheet(f.sheet,'fixture-'+f.bookingId),api:f.hw});
    throw Error('interrupted');
   },
  })});
  assert.equal(failed.status,'failed');
  assert.deepEqual(visible(f),{games:0,homework:Number(partial)});
  save([]);
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  await f.sync();
  assert.deepEqual(visible(f),{games:0,homework:Number(partial)});
  save([games]);
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  assert.deepEqual(visible(f),{games:2,homework:Number(partial)});
 });
});

test('a correction during a scheduled games download fences the pending publication',async()=>{
 const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[id]});
 await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
 const read=f.drive.read;
 f.drive.read=async fileId=>{
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
  return read(fileId);
 };
 const result=await f.sync();
 assert.deepEqual(result.rejections,[{materialId:id,code:'delivery_changed'}]);
 assert.equal(visible(f).games,0);
});

for (const refile of [false,true]) {
 test(`replacing the receipt during a scheduled game download prevents publication (refile=${refile})`,async()=>{
  const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-games-file';
  const save=()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[id]});
  const original=save();
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
  assert.equal(failed.status,'failed');
  const read=f.drive.read;
  f.drive.read=async fileId=>{
   handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?')
    .run(JSON.stringify({...f.receipt,slides:{...f.receipt.slides,id:'replacementSlides'}}),f.job.id);
   if(refile)assert.notEqual(save().releaseId,original.releaseId);
   return read(fileId);
  };
  const result=await f.sync();
  assert.deepEqual(result.rejections,[{materialId:id,code:'delivery_changed'}]);
  assert.equal(visible(f).games,0);
  f.drive.read=read;
  if(!refile)save();
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  assert.equal(visible(f).games,2);
 });
}

for (const change of ['deselect','disable','replace receipt']) {
 test(`scheduled homework rechecks authorization immediately before granting access: ${change}`,async()=>{
  const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-homework';
  const save=materialIds=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds});
  save([id]);
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
  assert.equal(failed.status,'failed');
  const ensure=f.hw.ensure;
  f.hw.ensure=(doc,parent,grantee,role,prior,checkCurrent,beforeWrite)=>
   ensure(doc,parent,grantee,role,prior,async()=>{
    await checkCurrent();
    if(change==='deselect')save([]);
    if(change==='disable')process.env.NATIVE_STUDENT_DELIVERY_ENABLED='false';
    if(change==='replace receipt'){
     handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?')
      .run(JSON.stringify({...f.receipt,slides:{...f.receipt.slides,id:'replacementSlides'}}),f.job.id);
     save([id]);
    }
   },beforeWrite);
  const result=await f.sync();
  assert.equal(f.hw.created,0);
  assert.equal(result.homework.failed,1);
  assert.equal(visible(f).homework,0);
 });
}
