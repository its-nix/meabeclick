import {coveragePractice,practicePolicyCurrent,publishedPractice} from './coverage-practice.ts';
import {readHomeworkApproval,sameHomeworkApproval} from './homework-approval.ts';
import {createHash} from 'node:crypto';
import {handle,inTransaction} from '../db.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport,type BookingRow} from '../reports/store.ts';
import type {WorkspaceCell} from '../../learning/workspace.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import {getNativeLessonJob} from './jobs.ts';
import {exportGamesFile,gamesFileText} from './games-file.ts';
import {approvedRelease} from './games.ts';
import {wasGameVersionApproved} from './game-versions.ts';
import {driveFileId,type ApprovalSheet} from './approval-sync.ts';
import {deliverableMaterials,lessonDelivery,practiceCoverage,PracticeCoverageError,receiptRelease,studentDeliveryEnabled,type DeliverableMaterial,type LessonDelivery} from './delivery-materials.ts';

const HEX64=/^[a-f0-9]{64}$/;
function fail(code:string):never{throw new Error(code);}

const headerKey=(h:unknown)=>String(h??'').trim().match(/\[([a-z][a-z0-9_]+)\]$/)?.[1]??String(h??'').trim();
function table(grids:Record<string,WorkspaceCell[][]>,name:'Materials'|'Assignments',idKey:string){
 const grid=grids[name];
 if(!Array.isArray(grid)||!Array.isArray(grid[0]))fail(`${name.toLowerCase()}_unavailable`);
 const keys=grid[0].map(headerKey);
 const col=(key:string)=>{const at=keys.indexOf(key);if(at<0||keys.indexOf(key,at+1)>=0)fail(`${name.toLowerCase()}_unavailable`);return at;};
 const idCol=col(idKey);
 return {
  col,
  row(id:string){
   const rows=grid.flatMap((r,i)=>i>0&&Array.isArray(r)&&String(r[idCol]??'').trim()===id?[i]:[]);
   if(rows.length>1)fail(`duplicate_row: ${id}`);
   return rows[0]??null;
  },
  get:(row:number,key:string)=>String(grid[row]?.[col(key)]??'').trim(),
 };
}

type Grids=Record<string,WorkspaceCell[][]>;

/** Resolve both identities on THIS snapshot. The signature deliberately excludes row/column positions. */
function reportTarget(grids:Grids,booking:BookingRow,releaseId:string,m:DeliverableMaterial,legacy=false) {
 const candidate=coveragePractice(releaseId);
 const historical=publishedPractice(booking.id,booking.student_id,releaseId,m.materialId,m.kind);
 const replacement=historical??candidate?.candidate??null;
 const replaced=m.kind==='homework'?replacement?.replaceHomework:replacement?.replaceGames;
 const objectiveIds=replaced
  ?[...new Set((m.kind==='homework'?replacement!.bundle.homework:replacement!.bundle.games.flatMap(g=>g.rounds)).map(t=>t.objectiveId))]
  :m.objectiveIds;
 const bundle=nativeReportBundle(booking);
 if(!bundle)throw Error('lesson_unavailable');
 function assertCoverage(){
  if(legacy)throw Error('delivery_changed');
  if(m.kind==='homework'&&m.nativeReviewRequired&&(!replaced||
    replacement?.docReviews?.at(-1)?.review?.status!=='pass'||replacement.docReviews.at(-1)?.error))throw Error('practice_native_review_required');
  if(replaced&&candidate?.state!=='approved')throw Error('practice_review_required');
  if(replaced&&!practicePolicyCurrent(booking.id,replacement!))throw Error('practice_policy_changed');
  const {covered}=practiceCoverage(booking);
  for(const id of m.diagnosticObjectiveIds??[]){
   if(!replacement||!replaced||!replacement.coverage.diagnosticObjectives.some(o=>o.id===id)||!replacement.docReviews?.length)throw new PracticeCoverageError('practice_diagnostic_review_required');
   covered.add(id);
  }
  if(!objectiveIds?.length||objectiveIds.some(id=>!covered.has(id)))throw new PracticeCoverageError('practice_coverage_mismatch');
  if(receiptRelease(booking.id,bundle!.jobId,bundle!.binding,m.diagnosticObjectiveIds)!==releaseId)throw Error('lesson_unavailable');
 }
 const M=table(grids,'Materials','material_id'),A=table(grids,'Assignments','assignment_id');
 const student=`student-${booking.student_id}`,lesson=`booking-${booking.id}`,prefix=`native-${bundle.jobId}`;
 const expected=m.kind==='homework'
  ?{id:`${prefix}-homework`,kind:'homework',provider:'google_docs',assignment:`${prefix}-homework-assignment`}
  :{id:`${prefix}-games-file`,kind:'game',provider:'google_drive',assignment:`${prefix}-games-assignment`};
 if(m.materialId!==expected.id)fail(`material_unknown: ${m.materialId}`);
 const r=M.row(m.materialId);
 if(r!==null&&(M.get(r,'review_status')==='retired'||M.get(r,'publication_status')==='retired'))fail(`material_retired: ${m.materialId}`);
 const a=A.row(expected.assignment);
 if(a!==null&&A.get(a,'status')==='cancelled')fail(`assignment_cancelled: ${m.materialId}`);
 if(r===null)fail(`material_missing: ${m.materialId}`);
 if(M.get(r,'audience')!=='student')fail(`material_not_student: ${m.materialId}`);
 if(M.get(r,'kind')!==expected.kind||M.get(r,'provider')!==expected.provider||M.get(r,'is_demo').toLowerCase()!=='false'||
    M.get(r,'student_id')!==student)fail(`material_mismatch: ${m.materialId}`);
 const url=M.get(r,'url');
 // The same exact-id reading homework-share applies, so a look-alike id cannot be approved and then silently skipped.
 const docId=url.match(/^https:\/\/docs\.google\.com\/document\/d\/([\w-]{10,200})(?:\/edit)?(?:[?#].*)?$/)?.[1];
 if(m.kind==='homework'?docId!==bundle.homeworkId:!driveFileId(url))fail(`material_mismatch: ${m.materialId}`);
 const fingerprint=M.get(r,'content_sha256');
 if(!HEX64.test(fingerprint)||(m.kind==='homework'&&fingerprint!==bundle.sourceHash))fail(`material_fingerprint: ${m.materialId}`);
 if(a===null)fail(`assignment_missing: ${m.materialId}`);
 if(A.get(a,'material_id')!==m.materialId||A.get(a,'student_id')!==student||A.get(a,'lesson_id')!==lesson||
    A.get(a,'is_demo').toLowerCase()!=='false')fail(`assignment_mismatch: ${m.materialId}`);
 const status=A.get(a,'status');
 if(!['draft','assigned','submitted','reviewed'].includes(status) ||
    !['draft','review','approved'].includes(M.get(r,'review_status')) ||
    !['draft','published'].includes(M.get(r,'publication_status')))fail(`invalid_decision: ${m.materialId}`);
 if(grids.Assignments.slice(1).some((row,i)=>i+1!==a && String(row[A.col('material_id')]??'').trim()===m.materialId))
  fail(`assignment_mismatch: ${m.materialId}`);
 if(m.kind==='games'){
  const {authored}=getNativeLessonJob(booking.id)!.snapshot as {authored?:{bundle:VisualLesson}};
  if(!authored || createHash('sha256').update(gamesFileText(exportGamesFile(authored.bundle,lesson))).digest('hex')!==fingerprint)
   fail(`material_fingerprint: ${m.materialId}`);
 }
 const sheetRelease=M.get(r,'release_id');
 const signature=createHash('sha256').update(JSON.stringify([bundle.binding,student,lesson,m.materialId,expected.assignment,
  m.kind==='homework'?docId:driveFileId(url),fingerprint,...(legacy?[]:[m.homeworkApproval??null]),...(replaced?[m.kind==='games'?replacement!.games!.sha256:replacement!.token]:[]),M.get(r,'review_status'),M.get(r,'publication_status'),sheetRelease,status])).digest('hex');
 const expectedRelease=sheetRelease||releaseId;
 const expectedFileId=m.kind==='games'?(replaced?replacement!.games!.id:driveFileId(url)):null;
 const expectedFingerprint=replaced&&m.kind==='games'?replacement!.games!.sha256:fingerprint;
 const homeworkApproval=replaced&&m.kind==='homework'?replacement!.homeworkApproval:m.homeworkApproval;
 const released=()=>{
  if(m.kind==='homework')return !!handle().prepare('SELECT 1 FROM native_homework_documents WHERE material_id=? AND doc_id=? AND student_id=?')
   .get(m.materialId,homeworkApproval?.docId??bundle!.homeworkId,booking.student_id);
  const live=approvedRelease(m.materialId);
  return live?.releaseId===expectedRelease&&(live.contentSha256===expectedFingerprint||wasGameVersionApproved(live.fileId,live.contentSha256))&&live.fileId===expectedFileId
   &&live.studentId===booking.student_id&&live.bookingId===booking.id;
 };
 return {signature,assertCoverage,released,privateReplacement:replaced&&!historical&&candidate?.state!=='approved',homeworkApproval,apply(){
  if(replaced){
   grids.Materials[r][M.col('url')]=m.kind==='homework'?replacement!.receipt.homework.url:replacement!.games!.url;
   grids.Materials[r][M.col('content_sha256')]=m.kind==='homework'?replacement!.receipt.sourceHash:replacement!.games!.sha256;
  }
  grids.Materials[r][M.col('review_status')]='approved';
  grids.Materials[r][M.col('publication_status')]='published';
  grids.Materials[r][M.col('release_id')]=sheetRelease||releaseId;
  if(!['assigned','submitted','reviewed'].includes(status))grids.Assignments[a][A.col('status')]='assigned';
 }};
}

export function authorizeReport(workspace:string,grids:Grids,booking:BookingRow,delivery:LessonDelivery) {
 inTransaction(()=>{
  const current=lessonDelivery(booking.id);
  if(!current || current.releaseId!==delivery.releaseId || JSON.stringify(current.materials)!==JSON.stringify(delivery.materials))throw Error('delivery_changed');
  const insert=handle().prepare(`INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature,material)
   VALUES(?,?,?,?,?,?) ON CONFLICT(workspace,material_id) DO UPDATE SET
   receipt_release=excluded.receipt_release,signature=excluded.signature,material=excluded.material,revoked=0
   WHERE booking_id=excluded.booking_id AND (receipt_release<>excluded.receipt_release OR (?=1 AND revoked=0 AND signature<>excluded.signature))`);
  for(const material of delivery.materials){
   const target=reportTarget(grids,booking,delivery.releaseId,material);
   if(target.released()&&handle().prepare('SELECT 1 FROM report_material_authorizations WHERE workspace=? AND material_id=? AND booking_id=? AND revoked=0')
     .get(workspace,material.materialId,booking.id))continue;
   target.assertCoverage();
   insert.run(workspace,material.materialId,booking.id,delivery.releaseId,target.signature,JSON.stringify(material),
    Number(coveragePractice(delivery.releaseId)?.state==='approved'));
  }
 });
}

/** The timer and explicit retries use the same view. After a tutor changes an authorization
 * field, only the manual Sheet decision applies. A return to draft cannot revive an observed withdrawal. */
export function reportApprovalSheet(sheet:ApprovalSheet,workspace:string,readDoc=readHomeworkApproval):ApprovalSheet {
 return {update:(cells,revision)=>sheet.update(cells,revision),async read(){
  const snapshot=await sheet.read();
  const grants=handle().prepare('SELECT * FROM report_material_authorizations WHERE workspace=? AND revoked=0').all(workspace);
  if(!grants.length)return snapshot;
  const grids=structuredClone(snapshot.grids);
  const publicationGuards:Record<string,()=>void>={},grantGuards:Record<string,()=>void>={},contentChecks:Record<string,()=>Promise<void>>={};
  for(const grant of grants){
   const booking=bookingForReport(Number(grant.booking_id)),id=String(grant.material_id);
   if(!booking || booking.status!=='confirmed')continue;
   try{
    const retained = grant.material ? JSON.parse(String(grant.material)) as DeliverableMaterial : null;
    const legacy = !retained || !Object.hasOwn(retained,'objectiveIds');
    const material=legacy?deliverableMaterials(booking).find(m=>m.materialId===id):retained;
    if(!material)continue;
    const target=reportTarget(grids,booking,String(grant.receipt_release),material,legacy);
    const {released}=target;
    if(target.privateReplacement&&!released())continue;
    if(target.signature===grant.signature){
     const selected=()=>lessonDelivery(booking.id)?.releaseId===grant.receipt_release&&lessonDelivery(booking.id)?.materials.some(m=>m.materialId===id);
     if(!released()&&(legacy||!selected()||!studentDeliveryEnabled()))continue;
     const assertCurrent=()=>{
      const current=bookingForReport(booking.id);
      const active=handle().prepare('SELECT * FROM report_material_authorizations WHERE workspace=? AND material_id=? AND revoked=0').get(workspace,id);
      try{
       if(!current||current.status!=='confirmed'||current.student_id!==booking.student_id||!active||active.signature!==grant.signature||active.receipt_release!==grant.receipt_release)throw Error('delivery_changed');
       const latest=reportTarget(structuredClone(snapshot.grids),current,String(grant.receipt_release),material,legacy);
       if(latest.signature!==grant.signature)throw Error('delivery_changed');
       if(!released()){
        if(!selected()||!studentDeliveryEnabled())throw Error('delivery_changed');
        latest.assertCoverage();
       }
      }catch{throw Error('delivery_changed');}
     };
     if(material.kind==='homework'){
      const approved=target.homeworkApproval;
      if(!approved&&!released())continue;
      grantGuards[id]=()=>{
       if(legacy||!studentDeliveryEnabled())throw Error('homework_grant_disabled');
      };
      contentChecks[id]=async()=>{
       // Students can edit their linked assignment after the first successful delivery.
       if(!released()&&(!approved||!sameHomeworkApproval(approved,await readDoc(approved.docId))))throw Error('homework_content_changed');
       assertCurrent();
      };
     }
     assertCurrent();publicationGuards[id]=assertCurrent;target.apply();continue;
    }
   }catch(error){
    // A missing/unreadable snapshot cannot grant access. An explicit withdrawal is durable.
    if(!/^(material_retired|assignment_cancelled):/.test(String((error as Error).message)))continue;
   }
   handle().prepare('UPDATE report_material_authorizations SET revoked=1 WHERE workspace=? AND material_id=? AND signature=?')
    .run(workspace,id,grant.signature);
  }
  return {...snapshot,grids,contentChecks,
   beforeMaterialPublish:id=>{snapshot.beforeMaterialPublish?.(id);publicationGuards[id]?.();},
   beforeHomeworkGrant:id=>{snapshot.beforeHomeworkGrant?.(id);grantGuards[id]?.();}};
 }};
}

/** Whether the approval pass actually released each material, from the site's own records. */
export function undelivered(delivery:LessonDelivery,result:unknown,grids:Record<string,WorkspaceCell[][]>,booking:BookingRow):string[] {
 const materials=table(grids,'Materials','material_id');
 const r=result as {rejections?:{materialId:string;code:string}[];homework?:{problems?:string[];error?:string}|null;error?:string}|null;
 const out:string[]=[];
 for(const m of delivery.materials){
  const replacement=publishedPractice(booking.id,booking.student_id,delivery.releaseId,m.materialId,m.kind)??coveragePractice(delivery.releaseId)?.candidate;
  if(m.kind==='games'){
   const release=approvedRelease(m.materialId),row=materials.row(m.materialId);
   if(row!==null && release && !r?.error && !r?.rejections?.some(x=>x.materialId===m.materialId) &&
      (!materials.get(row,'release_id') || release.releaseId===materials.get(row,'release_id')) &&
      (release.contentSha256===(replacement?.replaceGames?replacement.games!.sha256:materials.get(row,'content_sha256')) || wasGameVersionApproved(release.fileId,release.contentSha256)) && release.bookingId===booking.id &&
      release.studentId===booking.student_id && release.fileId===driveFileId(replacement?.replaceGames?replacement.games!.url:materials.get(row,'url')))continue;
   out.push(`${m.materialId}: ${r?.rejections?.find(x=>x.materialId===m.materialId)?.code??r?.error??'games_not_approved'}`);
  }else{
   const ready=handle().prepare('SELECT ready FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?').get(m.materialId,booking.student_id,replacement?.replaceHomework?replacement.receipt.homework.id:nativeReportBundle(booking)?.homeworkId??'');
   if(r?.homework && !r.homework.error && Number(ready?.ready)===1 && !r.homework.problems?.some(p=>p.startsWith(`${m.materialId}:`)))continue;
   out.push(r?.homework?.problems?.find(p=>p.startsWith(`${m.materialId}:`))??`${m.materialId}: homework_not_shared`);
  }
 }
 return out;
}
