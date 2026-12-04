// One tutor confirmation: the report is saved, then the lesson's existing
// student-audience materials are authorized by identity and delivered by the
// same approval sync the timer runs. These pin the owner gate (flag off →
// nothing visible), read/write races, idempotent retry, and that a failed
// delivery never takes the saved report with it.
import {beforeEach} from 'node:test';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'lesson-delivery-')),'db.sqlite');
beforeEach(t => {
  const previous = process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
    else process.env.NATIVE_STUDENT_DELIVERY_ENABLED = previous;
  });
  process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'true';
});

const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const G=await import('../../src/lib/server/native-learning/games.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const S=await import('../../src/lib/server/native-learning/approval-sync.ts');
const H=await import('../../src/lib/server/native-learning/homework-share.ts');
const Delivery=await import('../../src/lib/server/native-learning/delivery.ts');
const proofs=new Map();
const D={...Delivery,reportApprovalSheet(sheet,workspace,readDoc){return Delivery.reportApprovalSheet(sheet,workspace,readDoc??(async id=>{const found=[...proofs.values()].find(p=>p.docId===id);if(!found)throw Error('missing_doc');return {...found};}));},recordDeliveryIntent(input){return Delivery.recordDeliveryIntent({...input,homeworkApproval:proofs.get(input.bookingId)});}};
const Store=await import('../../src/lib/server/reports/store.ts');
const N=await import('../../src/lib/server/notices.ts');
const W=await import('../../src/lib/learning/workspace.ts');
const {nativeReportBundle}=await import('../../src/lib/server/reports/native-source.ts');
const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');

const sha=t=>createHash('sha256').update(t).digest('hex');
const FID='gamesFileAAAA1',DOC='homeworkDocAAAA',SLIDES='tutorSlidesAAAA',FOLDER='reviewFolderAAA';
let serial=0;

/** A finished lesson with a native draft in review and its Sheet rows, exactly as the worker registers them. */
function lesson(suffix='', {bookingTutor, enrollmentTutor, editBundle} = {}){
 const doc=DOC+suffix, fid=FID+suffix;
 serial++;
 const account=E.createAccount({name:'Parent',credential:'d'});
 const student=E.createStudent({code:`delivery-${serial}`,name:'Learner',accountId:account.id,credential:'d'});

 const enrollment=enrollmentTutor && E.upsertEnrollment({studentId:student.id,subject:'Math',teacherId:enrollmentTutor});
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment?.id,teacherId:bookingTutor,start:new Date(Date.UTC(2026,2,serial,10)).toISOString(),end:new Date(Date.UTC(2026,2,serial,11,30)).toISOString(),durationMin:90});
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id});
 const booking=handle().prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
 const bundle=visualDeckFixture();
 editBundle?.(bundle);
 bundle.slides[0].presenterNotes.explanation='TUTOR-ONLY-SPEAKER-NOTE';
 const version=sha(JSON.stringify(bundle));
 const receipt={version:1,state:'draft',sourceHash:'a'.repeat(64),reviewFolderId:FOLDER,homeworkContentHash:sha('original doc'),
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
 return {student,account,booking,bookingId,job,receipt,records,sheet,hw,drive,sync,context,workspace,get contextCalls(){return contextCalls;},prefix:`native-${job.id}`};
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
function confirmedCoverage(bookingId, covered) {
 const source={...nativeReportBundle(Store.bookingForReport(bookingId)),token:'f'.repeat(64),slides:{version:'1',name:'Synthetic deck',modifiedAt:'2026-01-01T00:00:00Z'}};
 return {verifiedNative:source,coverage:{source:'native',selection:'current',confirmed:true,token:source.token,
  topics:source.objectives.map(o=>({objectiveId:o.id,covered:covered?.includes(o.id) ?? true,comment:'PRIVATE-TOPIC-COMMENT'}))}};
}
const fileConfirmed=bookingId=>Store.fileReport({bookingId,note:'PRIVATE-TUTOR-NOTE',entries:[],
 expectedFiling:Store.reportForBooking(bookingId)?Store.lastReportFiling(Store.reportForBooking(bookingId).id):0,
 ...confirmedCoverage(bookingId)});
const visible=f=>({games:G.approvedGamesForStudent(f.student.id,f.bookingId).length,
 homework:H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id).length});

export {D, Delivery, J, S, confirmedCoverage, sha, DOC, FID, FOLDER, G, H, N, SLIDES, Store, cell, fileConfirmed, fileConfirmed as fileManual, handle, lesson, setCell, visible};
