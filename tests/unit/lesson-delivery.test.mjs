// One tutor confirmation: the report is saved, then the lesson's existing
// student-audience materials are authorized by identity and delivered by the
// same approval sync the timer runs. These pin the owner gate (flag off →
// nothing visible), read/write races, idempotent retry, and that a failed
// delivery never takes the saved report with it.
import {test,beforeEach} from 'node:test';
beforeEach(()=>{process.env.NATIVE_STUDENT_DELIVERY_ENABLED='true';});
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'lesson-delivery-')),'db.sqlite');
delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;

const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const G=await import('../../src/lib/server/native-learning/games.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const S=await import('../../src/lib/server/native-learning/approval-sync.ts');
const H=await import('../../src/lib/server/native-learning/homework-share.ts');
const Delivery=await import('../../src/lib/server/native-learning/delivery.ts');
const proofs=new Map();
const D={...Delivery,recordDeliveryIntent(input){return Delivery.recordDeliveryIntent({...input,homeworkApproval:proofs.get(input.bookingId)});}};
const P=await import('../../src/lib/server/native-learning/coverage-practice.ts');
const {nativeReviewRules}=await import('../../src/lib/learning/deck/review-rules.ts');
const Store=await import('../../src/lib/server/reports/store.ts');
const N=await import('../../src/lib/server/notices.ts');
const W=await import('../../src/lib/learning/workspace.ts');
const {nativeReportBundle}=await import('../../src/lib/server/reports/native-source.ts');
const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');

const sha=t=>createHash('sha256').update(t).digest('hex');
const FID='gamesFileAAAA1',DOC='homeworkDocAAAA',SLIDES='tutorSlidesAAAA',FOLDER='reviewFolderAAA';
let serial=0;

/** A finished lesson with a native draft in review and its Sheet rows, exactly as the worker registers them. */
function lesson(suffix='',edit=()=>{}){
 const doc=DOC+suffix, fid=FID+suffix;
 serial++;
 const account=E.createAccount({name:'Parent',credential:'d'});
 const student=E.createStudent({code:`delivery-${serial}`,name:'Learner',accountId:account.id,credential:'d'});

 const bookingId=E.reserveBooking({studentId:student.id,start:new Date(Date.UTC(2026,2,serial,10)).toISOString(),end:new Date(Date.UTC(2026,2,serial,11,30)).toISOString(),durationMin:90});
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id});
 const booking=handle().prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
 const bundle=visualDeckFixture();
 edit(bundle);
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
 hw.approval={docId:doc,revision:'doc-rev-1',contentHash:sha('original doc'),token:sha(doc)};
 proofs.set(bookingId,{...hw.approval});
 const workspace='fixture-'+bookingId, effective=D.reportApprovalSheet(sheet,workspace,async id=>{
  if(hw.replacementApproval?.docId===id)return {...hw.replacementApproval};
  if(id!==doc)throw Error('missing_doc');return {...hw.approval};
 });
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
const fileConfirmed=bookingId=>{
 const source={...nativeReportBundle(Store.bookingForReport(bookingId)),token:'f'.repeat(64),slides:{version:'1',name:'Synthetic deck',modifiedAt:'2026-01-01T00:00:00Z'}};
 return Store.fileReport({bookingId,note:'PRIVATE-TUTOR-NOTE',entries:[],expectedFiling:0,verifiedNative:source,
  coverage:{source:'native',selection:'current',confirmed:true,token:source.token,
   topics:source.objectives.map(o=>({objectiveId:o.id,covered:true,comment:'PRIVATE-TOPIC-COMMENT'}))}});
};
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
 const reportId=fileConfirmed(f.bookingId);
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
 const reportId=fileConfirmed(f.bookingId);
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
 const reportId=fileConfirmed(f.bookingId);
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-homework`]});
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
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'applied',out.lastError);
 assert.equal(cell(f.sheet,'Materials',`${f.prefix}-games-file`,'release_id'),'tutor-release');
 assert.equal(G.approvedRelease(`${f.prefix}-games-file`).releaseId,'tutor-release');
 assert.equal(cell(f.sheet,'Materials',`${f.prefix}-homework`,'review_status'),'review','an unselected material stays a draft');
 assert.deepEqual(visible(f),{games:2,homework:0});
});

test('tutor notes, speaker notes and solution keys never reach a student payload',async()=>{
 const f=lesson();
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family@example.test',f.account.id);
 let sent=null;
 assert.equal(await N.emailFamilyAfterReport(f.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[D.deliverableMaterials(f.booking).find(m=>m.kind==='homework').title]);

 const off=lesson();
 D.recordDeliveryIntent({bookingId:off.bookingId,reportId:fileConfirmed(off.bookingId),materialIds:[`${off.prefix}-homework`]});
 await D.deliverLesson(off.bookingId,{context:off.context});
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family2@example.test',off.account.id);
 assert.equal(await N.emailFamilyAfterReport(off.bookingId,{send:async r=>{sent=r;return true;}}),'sent');
 assert.deepEqual(sent.tasks,[],'an undelivered Doc is not announced');
});

test('a homework URL whose Doc id only starts with the registered one is refused before writing',async()=>{
 const f=lesson();
 setCell(f.sheet,'Materials',`${f.prefix}-homework`,'url',`https://docs.google.com/document/d/${DOC}EXTRA/edit`);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[`${f.prefix}-homework`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');assert.match(out.lastError,/material_mismatch/);assert.equal(f.sheet.writes.length,0);
});

test('declining every material persists the empty selection across corrections', async () => {
 const f=lesson(),reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
 assert.deepEqual(D.publicDelivery(D.lessonDelivery(f.bookingId)).materialIds,[]);
 await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(f.contextCalls,0);
});

test('a retry refuses a replaced lesson receipt before writing approvals',async()=>{
 const f=lesson(),reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const replacement={...f.receipt,slides:{...f.receipt.slides,id:'differentSlidesA'}};
 handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?').run(JSON.stringify(replacement),f.job.id);
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');
 assert.equal(f.sheet.writes.length,0);
});

test('a previous approved copy cannot satisfy a rejected replacement release',async()=>{
 const f=lesson(),id=f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[id]});
 const deps={enabled:()=>true,context:f.context};
 assert.equal((await D.deliverLesson(f.bookingId,deps)).status,'applied');
 setCell(f.sheet,'Materials',id,'release_id','edited-release');
 setCell(f.sheet,'Materials',id,'content_sha256','b'.repeat(64));
 const result=await D.deliverLesson(f.bookingId,{...deps,force:true});
 assert.equal(result.status,'failed');
 assert.match(result.lastError,/fingerprint/);
});

test('concurrent retries share a run and a new selection cannot overwrite its outcome',async()=>{
 const f=lesson(),reportId=fileConfirmed(f.bookingId);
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
 D.recordDeliveryIntent({bookingId:chosen.bookingId,reportId:fileConfirmed(chosen.bookingId),materialIds:[select('games-file'),select('homework')]});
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[f.prefix+'-games-file',f.prefix+'-homework']});
 f.drive.read=async()=>{throw Error('games temporarily unavailable');};
 const delivery=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(delivery.status,'failed');assert.deepEqual(visible(f),{games:0,homework:1});
 assert.deepEqual(await familyTasks(f),[delivery.materials.find(m=>m.kind==='homework').title]);
});
test('withdrawal hides the homework from a family notice despite its historical applied receipt',async()=>{
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[id]});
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[id]});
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
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[id]});
 assert.equal((await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context})).status,'applied');
 handle().prepare('UPDATE lesson_deliveries SET release_id=? WHERE booking_id=?').run('stale-report',f.bookingId);
 const row=handle().prepare('SELECT h.task FROM homework h JOIN native_homework_delivery d ON d.homework_id=h.id WHERE d.material_id=?').get(id);
 assert.notEqual(row.task,D.lessonDelivery(f.bookingId).materials[0].title);
 assert.deepEqual(await familyTasks(f),[row.task]);
});

test('the owner gate is checked again after the Sheet read before persisting authorization',async()=>{
 const f=lesson();let enabled=true;
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileConfirmed(f.bookingId),materialIds:[f.prefix+'-homework']});
 f.sheet.afterRead=()=>{enabled=false;};
 const result=await D.deliverLesson(f.bookingId,{enabled:()=>enabled,context:f.context});
 assert.equal(result.status,'disabled');
 assert.equal(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).n,0);
 assert.deepEqual(visible(f),{games:0,homework:0});
});

// L1: objective B is planned but was not taught. A whole file containing B must stay private.
function fileNative(f, covered, expectedFiling=0) {
  const source={...nativeReportBundle(f.booking),token:'f'.repeat(64),slides:{version:'1',name:'Synthetic deck',modifiedAt:'2026-01-01T00:00:00Z'}};
  return Store.fileReport({bookingId:f.bookingId,note:null,entries:[],expectedFiling,verifiedNative:source,
   coverage:{source:'native',selection:'current',confirmed:true,token:source.token,
    topics:source.objectives.map(o=>({objectiveId:o.id,covered:covered.includes(o.id),comment:null}))}});
}
test('L1: corrected coverage invalidates a queued report approval before any release',async()=>{
 const f=lesson();
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 await fileNative(f,[],Store.lastReportFiling(reportId));
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');
 assert.match(out.lastError,/practice_coverage|lesson_unavailable|report_approval_changed/);
 assert.deepEqual(visible(f),{games:0,homework:0});
});

test('L1: free-text coverage cannot assert a mapping to native objective identities',()=>{
 const f=lesson();
 const reportId=Store.fileReport({bookingId:f.bookingId,note:null,entries:[],expectedFiling:0,
  coverage:{source:'manual',topics:[{title:'area',covered:true,comment:null}]}});
 assert.throws(()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]}),/practice_coverage_required/);
 assert.equal(D.lessonDelivery(f.bookingId),null);
 const empty=D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
 assert.equal(empty.materials.length,0,'the report still saves without releasing unmapped content');
});
test('L1: unknown task objective mapping blocks only the affected material',async()=>{
 const f=lesson('',bundle=>{delete bundle.homework[0].objectiveId;});
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]});
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'applied',out.lastError);
 assert.deepEqual(visible(f),{games:2,homework:0});
});

test('L1: restoring old coverage cannot revive an earlier report authorization',async()=>{
 const f=lesson();
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:async()=>({workspace:'fixture-'+f.bookingId,sheet:f.sheet,sync:async()=>{throw Error('lost acknowledgement');}})});
 assert.equal(out.status,'failed');
 assert.ok(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).n);
 await fileNative(f,[],Store.lastReportFiling(reportId));
 await fileNative(f,['area'],Store.lastReportFiling(reportId));
 await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0},'only a fresh delivery confirmation may authorize the restored coverage version');
});


function nativePracticeDouble(f,proof){
 const events=[];
 const review=async({bundle,model,images,context})=>{
  events.push(context.stage??'generated-review');
  return {version:1,status:'pass',model,provider:'openai',session:'fresh',contentHash:sha(JSON.stringify(bundle)),rulesHash:sha(nativeReviewRules()),
   evidenceHash:sha(JSON.stringify({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}})),findings:[],reviewedImages:images.map(i=>i.name),checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true]))};
 };
 return {events,review,readDoc:async()=>({...proof}),
  nativeSnapshot:async()=>({fileId:proof.docId,mimeType:'application/vnd.google-apps.document',revision:proof.revision,contentHash:proof.contentHash,targets:[{id:'doc:body:0',kind:'doc',text:'Synthetic relevant question',editable:true}]}),
  nativeEvidence:async()=>[{name:'actual-doc-page',path:'/tmp/synthetic-native-doc.png',sha256:sha('native PDF fixture')}],
  generate:async({context})=>{events.push('generate');assert.deepEqual(context.history[0].taughtObjectives,[]);assert.deepEqual(context.history[0].diagnosticObjectives.map(o=>o.id),['area']);const b=visualDeckFixture();for(const t of [...b.homework,...b.games.flatMap(g=>g.rounds)]){t.support='guided';t.prompt='סמנו בעזרת הרמז את המרכז בגרף. '+t.prompt;}return b;},
  render:async()=>[{name:'practice.png',path:'/tmp/synthetic-practice.png',sha256:sha('image')}],
  publish:async bundle=>{events.push('publish');const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`));f.drive.read=async()=>({revisionId:'diagnostic-1',text});return {receipt:{...f.receipt,homework:{...f.receipt.homework,id:proof.docId,url:`https://docs.google.com/document/d/${proof.docId}/edit`}},games:{id:'diagnosticGamesAAA',url:'https://drive.google.com/file/d/diagnosticGamesAAA/view',sha256:sha(text)}};},
 };
}
test('L1: Doc edited after exact report approval is not shared; renewed exact approval preserves the Doc',async()=>{
 const f=lesson();const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]});
 f.hw.approval={...f.hw.approval,revision:'doc-rev-2',contentHash:sha('tutor edited document')};
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0);assert.equal(f.hw.created,0);
 assert.match(out.lastError,/homework_content_changed/);
 proofs.set(f.bookingId,{...f.hw.approval});
 fileNative(f,['area'],Store.lastReportFiling(reportId));
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]});
 const practice=nativePracticeDouble(f,f.hw.approval);
 const held=await D.deliverLesson(f.bookingId,{context:f.context,practice});assert.equal(held.lastError,'practice_review_required');
 assert.equal(visible(f).homework,0);assert.equal(f.hw.created,0);
 const candidate=P.coveragePractice(held.releaseId).candidate;
 assert.equal(candidate.homeworkApproval.docId,f.receipt.homework.id);
 assert.equal(candidate.docReviews.at(-1).review.status,'pass');
 assert.equal(await P.approveCoveragePractice(held.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,held.releaseId),practice.readDoc,f.hw.approval.token,practice),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.deepEqual(practice.events,['generated-review','coverage-practice-native-homework']);
 assert.equal(visible(f).homework,1);
 assert.equal(J.getNativeLessonJob(f.bookingId).bundle.homework.id,f.receipt.homework.id);
});

test('L1: partial A/B coverage reuses A, generates missing A rounds, reviews then exact-approves a private replacement',async()=>{
 const f=lesson('-partial',bundle=>{
  bundle.objectives.push({id:'B',title:'Untaught B'});
  bundle.homework[1].objectiveId='B';bundle.games[0].rounds[0].objectiveId='B';
 });
 const reportId=fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const original=J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle;
 const events=[];let published;let lostAcknowledgement=true;
 const proof={docId:'replacementDocAAA',revision:'replacement-1',contentHash:sha('A only'),token:sha('replacement token')};
 const practice={
  generate:async({context})=>{events.push('generate');assert.deepEqual(context.history[0].objectives.map(o=>o.id),['area']);return visualDeckFixture();},
  render:async bundle=>{events.push('render');assert.ok([...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].every(t=>t.objectiveId==='area'));return [{name:'practice.png',path:'/tmp/synthetic-practice.png',sha256:sha('image')}];},
  review:async({bundle,model,images,context})=>{if(context.stage!=='coverage-practice-native-homework')events.push('independent-review');return {version:1,status:'pass',contentHash:sha(JSON.stringify(bundle)),model,provider:'openai',session:'fresh',rulesHash:sha(nativeReviewRules()),evidenceHash:sha(JSON.stringify({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}})),findings:[],reviewedImages:images.map(i=>i.name),checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true]))};},
  publish:async bundle=>{events.push('private-candidate');if(lostAcknowledgement){lostAcknowledgement=false;throw Error('transient_drive');}published=bundle;const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`));f.drive.read=async()=>({revisionId:'filtered-1',text});
   return {receipt:{...f.receipt,sourceHash:sha('filtered'),reviewFolderId:'replacementFolderAAA',homework:{...f.receipt.homework,id:proof.docId,url:`https://docs.google.com/document/d/${proof.docId}/edit`}},games:{id:'replacementGamesAAA',url:'https://drive.google.com/file/d/replacementGamesAAA/view',sha256:sha(text)}};},
  readDoc:async()=>({...proof}),
  nativeSnapshot:async()=>({fileId:proof.docId,mimeType:'application/vnd.google-apps.document',revision:proof.revision,contentHash:proof.contentHash,targets:[{id:'doc:body:0',kind:'doc',text:proof.text??'Taught A question',editable:true}]}),
  nativeEvidence:async()=>[{name:'actual-doc-page',path:'/tmp/synthetic-native-doc.png',sha256:sha('native PDF fixture')}],
 };
 f.hw.replacementApproval={...proof};
 const lost=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(lost.lastError,'transient_drive');
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(first.lastError,'practice_review_required');assert.deepEqual(visible(f),{games:0,homework:0});
 assert.deepEqual(events,['generate','render','independent-review','private-candidate','private-candidate']);
 const candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(published.homework.filter(t=>original.homework.some(old=>old.id===t.id)),original.homework.filter(t=>t.objectiveId==='area'),'reuse exact appropriate A tasks');
 assert.equal(published.homework.length,original.homework.length,'replace missing homework with suitable A practice');
 assert.ok(published.games[0].rounds.some(t=>t.id===original.games[0].rounds[1].id),'retain suitable A round identity');
 await assert.rejects(()=>P.approveCoveragePractice(first.releaseId,'stale-token',()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc));
 await P.approveCoveragePractice(first.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc);
 const final=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(final.status,'applied',final.lastError);
 assert.deepEqual(visible(f),{games:2,homework:1});
 assert.ok(H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id)[0].url.includes(proof.docId));
 assert.ok(G.approvedGamesForStudent(f.student.id,f.bookingId).flatMap(g=>g.rounds).every(t=>t.objectiveId==='area'));
 assert.equal(J.getNativeLessonJob(f.bookingId).bundle.homework.id,f.receipt.homework.id,'original Drive receipt retained');
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle,original);
 const repeat=await D.deliverLesson(f.bookingId,{context:f.context,practice,force:true});assert.equal(repeat.status,'applied',repeat.lastError);
 assert.equal(events.length,5,'retry does not regenerate or overwrite');
});

test('REVIEW: coverage corrected during Drive fetch must prevent game publication',async()=>{
 const f=lesson();
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file']});
 const original=f.drive.read;
 f.drive.read=async id=>{
  await fileNative(f,[],Store.lastReportFiling(reportId));
  return original(id);
 };
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 console.log('REVIEW_RACE',JSON.stringify({status:out.status,visible:visible(f),coverage:Store.coverageHistory(reportId).at(-1).coverage.topics}));
 assert.equal(visible(f).games,0,'no game for now-untaught content may become visible');
});

test('REVIEW: timer must not complete an uncommitted release after owner gate closes',async()=>{
 process.env.NATIVE_STUDENT_DELIVERY_ENABLED='true';
 const f=lesson();
 const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file',f.prefix+'-homework']});
 const out=await D.deliverLesson(f.bookingId,{context:async()=>({workspace:'fixture-'+f.bookingId,sheet:f.sheet,sync:async()=>{throw Error('sync unavailable');}})});
 assert.equal(out.status,'failed');
 assert.deepEqual(visible(f),{games:0,homework:0});
 delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
 await f.sync();
 console.log('REVIEW_GATE',JSON.stringify({enabled:D.studentDeliveryEnabled(),visible:visible(f)}));
 assert.deepEqual(visible(f),{games:0,homework:0});
});

test('L1: closing the gate during a Drive game read prevents final publication',async()=>{
 const f=lesson();const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file']});
 const read=f.drive.read;f.drive.read=async id=>{delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;return read(id);};
 await D.deliverLesson(f.bookingId,{context:f.context});assert.deepEqual(visible(f),{games:0,homework:0});
});
test('L1: closing the gate during homework verification prevents unfinished publication and revokes its grant',async()=>{
 const f=lesson();const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 f.hw.verifyDelivery=async()=>{delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;return null;};
 await D.deliverLesson(f.bookingId,{context:f.context});assert.equal(visible(f).homework,0);
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_grants WHERE material_id=?').get(f.prefix+'-homework').n,0);
});
test('L1: gate closure preserves released access and independent manual Sheet approvals',async()=>{
 const released=lesson('-released');const reportId=fileConfirmed(released.bookingId);
 D.recordDeliveryIntent({bookingId:released.bookingId,reportId,materialIds:[released.prefix+'-homework',released.prefix+'-games-file']});
 assert.equal((await D.deliverLesson(released.bookingId,{context:released.context})).status,'applied');
 delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;await released.sync();
 assert.deepEqual(visible(released),{games:2,homework:1});
 const manual=lesson('-manual');
 for(const m of manual.records.Materials.filter(m=>m.audience==='student')){
  setCell(manual.sheet,'Materials',m.material_id,'review_status','approved');setCell(manual.sheet,'Materials',m.material_id,'publication_status','published');setCell(manual.sheet,'Materials',m.material_id,'release_id','manual-human');
 }
 for(const a of manual.records.Assignments)setCell(manual.sheet,'Assignments',a.assignment_id,'status','assigned');
 await manual.sync();assert.deepEqual(visible(manual),{games:2,homework:1});
});
test('L1: explicit diagnostic choice prepares new guided questions, reviews, then awaits human approval without changing actual coverage',async()=>{
 const f=lesson();const reportId=fileNative(f,[]);
 assert.throws(()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file']}),/practice_objective_required/);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file'],diagnosticObjectiveIds:['area']});
 const original=structuredClone(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle);
 const proof={docId:'diagnosticDocAAAA',revision:'1',contentHash:sha('diagnostic'),token:sha('diagnostic-token')};
 const practice=nativePracticeDouble(f,proof);
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(visible(f).games,0,'diagnostic choice cannot relabel ordinary untaught practice as suitable');
 assert.equal(first.lastError,'practice_review_required');
 const c=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(practice.events,['generate','generated-review','publish','coverage-practice-native-homework']);
 assert.deepEqual(c.coverage.taughtObjectives,[]);assert.deepEqual(c.coverage.diagnosticObjectives.map(o=>o.id),['area']);
 assert.ok(c.bundle.games.flatMap(g=>g.rounds).every(t=>t.support==='guided'&&!original.games.flatMap(g=>g.rounds).some(old=>old.prompt===t.prompt)));
 await P.approveCoveragePractice(first.releaseId,c.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 const final=await D.deliverLesson(f.bookingId,{context:f.context,practice});assert.equal(final.status,'applied',final.lastError);
 assert.equal(visible(f).games,2);assert.ok(G.approvedGamesForStudent(f.student.id,f.bookingId).flatMap(g=>g.rounds).every(t=>t.support==='guided'));
 assert.ok(Store.coverageHistory(reportId).at(-1).coverage.topics.every(t=>t.covered===false));
 assert.equal(Store.coverageHistory(reportId).length,1,'no second routine report confirmation');
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle,original);
});
test('L1 diagnostic guards reject ordinary relabelled, unsupported and absent diagnostic questions',()=>{
 const parent=visualDeckFixture();const proposal=visualDeckFixture();
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/);
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.support='guided';
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/,'metadata-only guided relabelling is insufficient');
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.prompt='New prerequisite diagnostic: '+t.prompt;
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),proposal,new Set(['B'])),/practice_diagnostic_unsuitable/,'selected diagnostic objective needs relevant questions');
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.hints=[];
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/);
});

const Feedback=await import('../../src/lib/server/learning-feedback/store.ts');
function homeworkEdit(f){
 const docId=f.receipt.homework.id;
 Feedback.registerFeedbackArtifact({fileId:docId,title:'Synthetic homework',kind:'homework',mimeType:'application/vnd.google-apps.document',bookingId:f.bookingId,sourceVersion:'synthetic-v1'});
 Feedback.ingestFeedbackComments(docId,[{id:'wording',content:'Clarify this sentence',replies:[]}]);
 const queued=Feedback.queueFeedbackReview(docId,'doc-revision-1','synthetic-content-hash');
 const claimed=Feedback.claimFeedbackReview({id:queued.id});
 const reviewed=Feedback.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{summary:'Clarify wording',patches:[{targetId:'doc:body:0',oldText:'Old wording',newText:'Clear wording'}]},validation:{status:'pass'}});
 return Feedback.beginFeedbackApply({id:reviewed.id,sourceRevision:reviewed.sourceRevision,contentHash:reviewed.contentHash});
}
test('H1 reciprocal fence: an applying homework edit blocks reservation, Google grants and publication',async()=>{
 const f=lesson('-feedback-held');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const edit=homeworkEdit(f);assert.equal(edit.state,'applying');
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0,'an edit pending independent verification cannot become family-visible');
 assert.equal(f.hw.created,0,'no Google grant is attempted while held');
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_delivery WHERE doc_id=?').get(f.receipt.homework.id).n,0,'the hold wins before delivery reservation');
 assert.match(out.lastError,/homework_edit_pending/);
 assert.equal(Feedback.feedbackHomeworkHeld(f.receipt.homework.id),true);
 Feedback.finishFeedbackApply({id:edit.id,attempt:edit.attempts,result:{validation:{status:'pass'},verified:true},reviewedHomework:[{id:edit.id,attempt:edit.attempts}]});
 assert.equal(Feedback.feedbackHomeworkHeld(f.receipt.homework.id),false);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied','the exact independently verified attempt releases the existing decision');
});
test('H1 reciprocal fence: a reserved homework delivery prevents a feedback edit from starting',async()=>{
 const f=lesson('-feedback-reserved');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const place=f.hw.place;let checked=false;
 f.hw.place=async target=>{
  checked=true;assert.throws(()=>homeworkEdit(f),/feedback_assigned_material/);
  return place(target);
 };
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(checked,true);assert.equal(out.status,'applied',out.lastError);
});
test('H1 reciprocal fence: failed post-apply verification keeps homework private',async()=>{
 const f=lesson('-feedback-uncertain');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const edit=homeworkEdit(f);
 Feedback.failFeedbackReview({id:edit.id,attempt:edit.attempts,code:'feedback_verification_failed'});
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0,'a blocked/uncertain edit still requires verification before sharing');
 assert.equal(f.hw.created,0);assert.match(out.lastError,/homework_edit_pending/);
});

// Inject durable state at the async seam to exercise each consumer guard. The real
// feedbackHomeworkHeld implementation reads SQLite; no helper or store is mocked.
for(const boundary of ['grant','final-publication'])test(`H1 durable hold is checked at ${boundary} after awaited work`,async()=>{
 const f=lesson('-hold-'+boundary);const reportId=fileConfirmed(f.bookingId);
 const edit=homeworkEdit(f);
 handle().prepare('UPDATE learning_feedback_runs SET homework_edit_pending=0 WHERE id=?').run(edit.id);
 const held=()=>{handle().prepare('UPDATE learning_feedback_runs SET homework_edit_pending=1 WHERE id=?').run(edit.id);assert.equal(Feedback.feedbackHomeworkHeld(f.receipt.homework.id),true);};
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 if(boundary==='grant')f.hw.ensure=async(doc,parent,grantee,role,prior,checkCurrent,beforeWrite)=>{await checkCurrent();held();beforeWrite();throw Error('grant should not execute');};
 else f.hw.verifyDelivery=async()=>{held();return null;};
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0);assert.match(out.lastError,/homework_edit_pending/);
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_grants WHERE doc_id=?').get(f.receipt.homework.id).n,0);
});

test('L1 regression: renewed Doc token cannot release an edited replacement with stale coverage review',async()=>{
 const f=lesson('-partial',bundle=>{
  bundle.objectives.push({id:'B',title:'Untaught B'});
  bundle.homework[1].objectiveId='B';bundle.games[0].rounds[0].objectiveId='B';
 });
 const reportId=fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const original=J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle;
 const events=[];let published;let lostAcknowledgement=true;
 const proof={docId:'replacementDocAAA',revision:'replacement-1',contentHash:sha('A only'),token:sha('replacement token')};
 let nativeReviews=0;
 const practice={
  generate:async({context})=>{events.push('generate');assert.deepEqual(context.history[0].objectives.map(o=>o.id),['area']);return visualDeckFixture();},
  render:async bundle=>{events.push('render');assert.ok([...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].every(t=>t.objectiveId==='area'));return [{name:'practice.png',path:'/tmp/synthetic-practice.png',sha256:sha('image')}];},
  review:async({bundle,model,images,context})=>{if(context.stage!=='coverage-practice-native-homework')events.push('independent-review');else {nativeReviews++;if(context.nativeSnapshot.targets.some(t=>t.text.includes('Untaught B')))return {version:1,status:'blocked',model,provider:'openai',session:'fresh',contentHash:sha(JSON.stringify(bundle)),rulesHash:sha(nativeReviewRules()),evidenceHash:sha('failed-review'),findings:[{severity:'blocker',target:'doc:body:0',issue:'Untaught B',requestedChange:'Remove B'}],reviewedImages:images.map(i=>i.name),checks:{}};}return {version:1,status:'pass',contentHash:sha(JSON.stringify(bundle)),model,provider:'openai',session:'fresh',rulesHash:sha(nativeReviewRules()),evidenceHash:sha(JSON.stringify({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}})),findings:[],reviewedImages:images.map(i=>i.name),checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true]))};},
  publish:async bundle=>{events.push('private-candidate');if(lostAcknowledgement){lostAcknowledgement=false;throw Error('transient_drive');}published=bundle;const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`));f.drive.read=async()=>({revisionId:'filtered-1',text});
   return {receipt:{...f.receipt,sourceHash:sha('filtered'),reviewFolderId:'replacementFolderAAA',homework:{...f.receipt.homework,id:proof.docId,url:`https://docs.google.com/document/d/${proof.docId}/edit`}},games:{id:'replacementGamesAAA',url:'https://drive.google.com/file/d/replacementGamesAAA/view',sha256:sha(text)}};},
  readDoc:async()=>({...proof}),
  nativeSnapshot:async()=>({fileId:proof.docId,mimeType:'application/vnd.google-apps.document',revision:proof.revision,contentHash:proof.contentHash,targets:[{id:'doc:body:0',kind:'doc',text:proof.text??'Taught A question',editable:true}]}),
  nativeEvidence:async()=>[{name:'actual-doc-page',path:'/tmp/synthetic-native-doc.png',sha256:sha('native PDF fixture')}],
 };
 f.hw.replacementApproval={...proof};
 const lost=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(lost.lastError,'transient_drive');
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(first.lastError,'practice_review_required');assert.deepEqual(visible(f),{games:0,homework:0});
 assert.deepEqual(events,['generate','render','independent-review','private-candidate','private-candidate']);
 const candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(published.homework.filter(t=>original.homework.some(old=>old.id===t.id)),original.homework.filter(t=>t.objectiveId==='area'),'reuse exact appropriate A tasks');
 assert.equal(published.homework.length,original.homework.length,'replace missing homework with suitable A practice');
 assert.ok(published.games[0].rounds.some(t=>t.id===original.games[0].rounds[1].id),'retain suitable A round identity');
 await assert.rejects(()=>P.approveCoveragePractice(first.releaseId,'stale-token',()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc));
 proof.revision='replacement-2';proof.text='Untaught B question';proof.contentHash=sha(proof.text);proof.token=sha('renewed human token');
 f.hw.replacementApproval={...proof};
 await P.approveCoveragePractice(first.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(visible(f).homework,0,'a new live token is not an independent review of the edited Doc');
 assert.equal(nativeReviews,2,'the changed actual Doc gets a fresh review');
 let held=P.coveragePractice(first.releaseId);
 assert.equal(held.state,'review');assert.equal(held.candidate.docReviews.at(-1).review.status,'blocked');
 assert.equal(held.candidate.docReviews.at(-1).review.findings[0].issue,'Untaught B');
 assert.notEqual(held.candidate.token,candidate.token);
 await assert.rejects(()=>P.approveCoveragePractice(first.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),/practice_approval_changed/);
 const nativeReview=practice.review;practice.review=async()=>{throw Object.assign(Error('quota'),{kind:'engine-quota'});};
 assert.equal(await P.approveCoveragePractice(first.releaseId,held.candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),false);
 held=P.coveragePractice(first.releaseId);assert.equal(held.state,'review');assert.equal(held.candidate.docReviews.at(-1).error,'engine-quota');assert.equal(visible(f).homework,0);
 practice.review=nativeReview;
 proof.revision='replacement-3';proof.text='Taught A corrected question';proof.contentHash=sha(proof.text);proof.token=sha('corrected token');f.hw.replacementApproval={...proof};
 assert.equal(await P.approveCoveragePractice(first.releaseId,held.candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),false,'fresh passing review awaits a later human approval');
 held=P.coveragePractice(first.releaseId);assert.equal(held.state,'review');assert.equal(held.candidate.docReviews.length,4);
 assert.equal(held.candidate.docReviews.at(-1).review.status,'pass');
 assert.equal(visible(f).homework,0);
 assert.equal(await P.approveCoveragePractice(first.releaseId,held.candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),true);
 proof.revision='replacement-4';proof.text='Taught A final tutor edit';proof.contentHash=sha(proof.text);proof.token=sha('final tutor edit token');f.hw.replacementApproval={...proof};
 const changedAfterApproval=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(visible(f).homework,0);held=P.coveragePractice(first.releaseId);assert.equal(held.state,'review','an edit after approval reopens review instead of permanently stranding the private draft');
 assert.notEqual(held.candidate.token,candidate.token);
 assert.equal(await P.approveCoveragePractice(first.releaseId,held.candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),false);
 held=P.coveragePractice(first.releaseId);
 assert.equal(await P.approveCoveragePractice(first.releaseId,held.candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.equal(visible(f).homework,1);assert.equal(P.coveragePractice(first.releaseId).candidate.receipt.homework.id,proof.docId);
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle,original);
});

test('L1: native revision races during review and subsequent human approval retain a retryable private Doc',async()=>{
 const f=lesson('-native-race');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 f.hw.approval={...f.hw.approval,revision:'edited-1',contentHash:sha('edit-1'),token:sha('edit-token-1')};proofs.set(f.bookingId,{...f.hw.approval});
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const proof={...f.hw.approval};const practice=nativePracticeDouble(f,proof);
 const readEvidence=practice.nativeEvidence;practice.nativeEvidence=async(...args)=>{proof.revision='edited-2';proof.contentHash=sha('edit-2');proof.token=sha('edit-token-2');return readEvidence(...args);};
 const out=await D.deliverLesson(f.bookingId,{context:f.context,practice});let c=P.coveragePractice(out.releaseId).candidate;
 assert.equal(c.docReviews.at(-1).error,'homework_content_changed');assert.equal(visible(f).homework,0);
 practice.nativeEvidence=readEvidence;
 assert.equal(await P.approveCoveragePractice(out.releaseId,c.token,()=>D.assertDeliveryCurrent(f.bookingId,out.releaseId),practice.readDoc,proof.token,practice),false);
 c=P.coveragePractice(out.releaseId).candidate;assert.equal(c.docReviews.at(-1).review.status,'pass');
 let reads=0;const racingRead=async()=>{reads++;if(reads===2){proof.revision='edited-3';proof.contentHash=sha('edit-3');proof.token=sha('edit-token-3');}return {...proof};};
 await assert.rejects(()=>P.approveCoveragePractice(out.releaseId,c.token,()=>D.assertDeliveryCurrent(f.bookingId,out.releaseId),racingRead,proof.token,practice),/homework_content_changed/);
 assert.equal(P.coveragePractice(out.releaseId).state,'review');assert.equal(visible(f).homework,0);assert.equal(f.hw.created,0);
 assert.equal(P.coveragePractice(out.releaseId).candidate.receipt.homework.id,f.receipt.homework.id);
});

test('L1: selecting a new diagnostic preserves all suitable taught work and adds relevant diagnostic questions',()=>{
 const parent=visualDeckFixture();parent.objectives.push({id:'prerequisite-b',title:'Unknown readiness B'});
 const proposal=visualDeckFixture();proposal.objectives=[{id:'prerequisite-b',title:'Unknown readiness B'}];
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)]){t.objectiveId='prerequisite-b';t.support='guided';t.prompt='Prerequisite diagnostic B: '+t.prompt;}
 for(const slide of proposal.slides)slide.objectiveId='prerequisite-b';for(const t of proposal.tasks)t.objectiveId='prerequisite-b';
 const out=P.coveredPracticeBundle(parent,new Set(['area']),proposal,new Set(['prerequisite-b']));
 assert.deepEqual(out.homework.filter(t=>t.objectiveId==='area'),parent.homework);
 assert.ok(out.homework.some(t=>t.objectiveId==='prerequisite-b'));
 for(const [i,g] of out.games.entries()){assert.deepEqual(g.rounds.filter(t=>t.objectiveId==='area'),parent.games[i].rounds);assert.ok(g.rounds.some(t=>t.objectiveId==='prerequisite-b'));}
});

test('L1: legacy approvals lacking native evidence reopen on the same Doc and recover their current coverage contract',async()=>{
 const f=lesson('-legacy-review');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 f.hw.approval={...f.hw.approval,revision:'edited',contentHash:sha('legacy-edit'),token:sha('legacy-token')};proofs.set(f.bookingId,{...f.hw.approval});
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const practice=nativePracticeDouble(f,f.hw.approval);const out=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 const c=P.coveragePractice(out.releaseId).candidate;delete c.docReviews;delete c.coverage;
 handle().prepare("UPDATE native_practice_candidates SET state='approved',candidate=? WHERE release_id=?").run(JSON.stringify(c),out.releaseId);
 await D.deliverLesson(f.bookingId,{context:f.context,practice});
 const held=P.coveragePractice(out.releaseId);assert.equal(held.state,'review');assert.equal(visible(f).homework,0);
 assert.deepEqual(held.candidate.coverage.taughtObjectives.map(o=>o.id),['area']);
 assert.equal(held.candidate.receipt.homework.id,f.receipt.homework.id);
});

test('a correction without delivery waits for the original homework before claiming the one family email, even after a minute', async t=>{
 const f=lesson();
 handle().prepare('UPDATE accounts SET is_self=1,email=? WHERE id=?').run('correction@example.test',f.account.id);
 const source={...nativeReportBundle(Store.bookingForReport(f.bookingId)),token:'f'.repeat(64),slides:{version:'1',name:'Synthetic deck',modifiedAt:'2026-01-01T00:00:00Z'}};
 const save = extra => Store.fileReport({bookingId:f.bookingId,note:'fixture',entries:[],
  verifiedNative:source,coverage:{source:'native',selection:'current',confirmed:true,token:source.token,topics:source.objectives.map(o=>({objectiveId:o.id,covered:true,comment:null}))},...extra});
 const reportId=save({expectedFiling:0,recordDelivery(reportId){
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 }});
 let resume;
 const paused=new Promise(resolve=>{resume=resolve;});
 let reachedPause=false;
 const delivery=D.deliverLesson(f.bookingId,{
  practice:{readDoc:async()=>({...f.hw.approval})},enabled:()=>true,
  context:async()=>{reachedPause=true;await paused;return f.context();},
 });
 while(!reachedPause&&!D.lessonDelivery(f.bookingId)?.lastError)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(reachedPause,true,'the original delivery is paused before the correction is filed');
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

test('filing a report commits its delivery intent together with the note',()=>{
 const f=lesson(), materialId=f.prefix+'-homework';
 const source={...nativeReportBundle(Store.bookingForReport(f.bookingId)),token:'f'.repeat(64),slides:{version:'1',name:'Synthetic deck',modifiedAt:'2026-01-01T00:00:00Z'}};
 function file(interrupt){
  return Store.fileReport({bookingId:f.bookingId,note:'fixture',entries:[],expectedFiling:0,
   verifiedNative:source,coverage:{source:'native',selection:'current',confirmed:true,token:source.token,topics:source.objectives.map(o=>({objectiveId:o.id,covered:true,comment:null}))},recordDelivery(reportId){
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
