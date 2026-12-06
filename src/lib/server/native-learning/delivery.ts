/**
 * Lesson delivery after a report: the tutor's one report confirmation stands in
 * for the hand edits she used to make in the index Sheet.
 *
 * The report transaction records a delivery intent here
 * (which of the lesson's EXISTING student-audience materials to release), then
 * deliverLesson binds each material and assignment to its receipt and workspace in SQLite.
 * Each reconciliation projects that decision onto an in-memory snapshot. Human Sheet
 * approvals remain authoritative and the site never writes their cells.
 *
 * Owner gate: PRODUCT.md keeps automatic student release blocked until the
 * owner enables it. With NATIVE_STUDENT_DELIVERY_ENABLED off the intent is
 * recorded as 'disabled' and Google is never contacted.
 *
 * Delivery never touches the saved report: it runs after the report's own
 * transaction, and a failure is recorded here for a retry. Re-running is
 * idempotent: authorizations are unique by workspace and material, and the
 * existing reconcilers deduplicate game copies and homework grants.
 */
import {handle,inTransaction} from '../db.ts';
import {ReportConflict} from '../reports/coverage.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport} from '../reports/store.ts';
import {coveragePractice,prepareCoveragePractice,recheckPracticeHomework,type CoveragePracticeDeps} from './coverage-practice.ts';
import type {NativeBundleReceipt} from './bundle.ts';
import {getNativeLessonJob} from './jobs.ts';
import {sameHomeworkApproval,type HomeworkApproval} from './homework-approval.ts';
import type {ApprovalSheet} from './approval-sync.ts';
import {authorizeReport,undelivered} from './delivery-approval.ts';
import {deliveryRevision,checkDeliverySelection,DeliverySelectionError,lessonDelivery,practiceCoverage,checkPracticeCoverage,PracticeCoverageError,receiptRelease,studentDeliveryEnabled,type DeliveryStatus,type LessonDelivery} from './delivery-materials.ts';

export {reportApprovalSheet} from './delivery-approval.ts';
export {checkDeliverySelection,deliverableMaterials,deliveriesAwaitingRetry,DeliverySelectionError,lessonDelivery,practiceCoverage,PracticeCoverageError,publicDelivery,reportHomeworkTitle,studentDeliveryEnabled} from './delivery-materials.ts';
export type {DeliverableMaterial,DeliveryKind,DeliveryStatus,LessonDelivery} from './delivery-materials.ts';

/** What a delivery pass needs from Google; tests pass a double. */
export interface DeliveryContext {workspace:string;sheet:ApprovalSheet;sync:()=>Promise<unknown>}
export interface DeliveryDeps {enabled?:()=>boolean;context?:()=>Promise<DeliveryContext|null>;force?:boolean;practice?:CoveragePracticeDeps;practiceRecovery?:{claimToken:string|null}}

const now=()=>new Date().toISOString();
const safeCode=(e:unknown)=>String((e as Error)?.message??'error').replace(/[^\w :;,.-]/g,'').slice(0,200)||'error';
function fail(code:string):never{throw new Error(code);}

export function assertDeliveryCurrent(bookingId:number,releaseId:string,revision?:string){
 const booking=bookingForReport(bookingId),bundle=booking&&nativeReportBundle(booking),delivery=lessonDelivery(bookingId);
 if(!booking||booking.status!=='confirmed'||!bundle||!delivery||receiptRelease(bookingId,bundle.jobId,bundle.binding,delivery.materials[0]?.diagnosticObjectiveIds)!==releaseId||delivery.releaseId!==releaseId||(revision!==undefined&&deliveryRevision(delivery)!==revision))throw Error('report_approval_changed');
}

/**
 * Records (or updates) the booking's delivery intent. An already-applied intent keeps its status when the new
 * selection adds nothing; un-selecting a delivered material does not withdraw it (that stays a Sheet edit).
 */
export function recordDeliveryIntent(input:{bookingId:number;reportId:number|null;materialIds:unknown;binding?:unknown;homeworkApproval?:HomeworkApproval;diagnosticObjectiveIds?:unknown}):LessonDelivery|null {
 const booking=bookingForReport(input.bookingId);
 if(!booking)throw new DeliverySelectionError();
 const materials=checkDeliverySelection(booking,input.materialIds).map(m=>m.kind==='homework'&&input.homeworkApproval?{...m,homeworkApproval:input.homeworkApproval}:m);
 const bundle=nativeReportBundle(booking);
 if(input.binding!==undefined && input.binding!==bundle?.binding)throw new ReportConflict();
 const existing=lessonDelivery(booking.id),at=now();
 for(const material of materials){
  const prior=existing?.materials.find(m=>m.materialId===material.materialId);
  if(material.kind==='homework'&&prior?.homeworkApproval&&material.homeworkApproval&&(!sameHomeworkApproval(prior.homeworkApproval,material.homeworkApproval)||prior.nativeReviewRequired))material.nativeReviewRequired=true;
  if(material.kind==='homework'&&material.homeworkApproval?.contentHash!==bundle?.homeworkContentHash)material.nativeReviewRequired=true;
 }
 // No current native lesson means nothing was offered (so nothing chosen): keep whatever was recorded before.
 if(!bundle)return existing;
 if(materials.length){
  if(materials.some(m=>m.kind==='homework'&&m.homeworkApproval?.docId!==bundle.homeworkId))throw new DeliverySelectionError();
  const coverage=practiceCoverage(booking);
  const diagnostic=input.diagnosticObjectiveIds??[];
  if(!Array.isArray(diagnostic)||diagnostic.some(id=>typeof id!=='string'||!bundle.objectives.some(o=>o.id===id))||new Set(diagnostic).size!==diagnostic.length)throw new DeliverySelectionError();
  const ids=[...diagnostic].sort() as string[];
  if(!coverage.covered.size&&!ids.length)throw new PracticeCoverageError('practice_objective_required');
  if(ids.some(id=>coverage.covered.has(id)))throw new PracticeCoverageError('practice_diagnostic_already_taught');
  if(ids.length)for(const material of materials)material.diagnosticObjectiveIds=ids;
 }
 // Empty selections can save a manual report without authorizing any content.
 const releaseId=materials.length?receiptRelease(booking.id,bundle.jobId,bundle.binding,materials[0]?.diagnosticObjectiveIds):'report-empty';
 if(inFlight.has(booking.id)){
  if(existing?.releaseId===releaseId && JSON.stringify(existing.materials)===JSON.stringify(materials))return existing;
  throw new ReportConflict();
 }
 if(existing?.status==='applied'&&existing.releaseId===releaseId&&materials.every(m=>existing.materials.some(e=>e.materialId===m.materialId))){
  handle().prepare('UPDATE lesson_deliveries SET report_id=COALESCE(?,report_id),updated_at=? WHERE booking_id=?').run(input.reportId,at,booking.id);
  return lessonDelivery(booking.id);
 }
 return inTransaction(()=>{
  handle().prepare(`DELETE FROM report_material_authorizations AS a WHERE booking_id=? AND revoked=0 AND material_id NOT IN (SELECT value FROM json_each(?)) AND NOT EXISTS(SELECT 1 FROM native_homework_delivery h WHERE h.material_id=a.material_id AND h.student_id=? AND h.ready=1) AND NOT EXISTS(SELECT 1 FROM native_games g WHERE g.material_id=a.material_id AND g.student_id=? AND g.booking_id=a.booking_id)`).run(booking.id,JSON.stringify(materials.map(m=>m.materialId)),booking.student_id,booking.student_id);
 const status:DeliveryStatus=studentDeliveryEnabled()?'pending':'disabled';
 handle().prepare(`INSERT INTO lesson_deliveries (booking_id,report_id,materials,release_id,status,last_error,attempts,created_at,updated_at)
  VALUES (?,?,?,?,?,NULL,0,?,?)
  ON CONFLICT(booking_id) DO UPDATE SET report_id=COALESCE(excluded.report_id,report_id),materials=excluded.materials,release_id=excluded.release_id,applied_at=NULL,
   status=excluded.status,last_error=NULL,updated_at=excluded.updated_at`)
  .run(booking.id,input.reportId,JSON.stringify(materials),releaseId,status,at,at);
 return lessonDelivery(booking.id);
 });
}

function setStatus(bookingId:number,status:DeliveryStatus,error:string|null,attempt=false){
 const at=now();
 handle().prepare(`UPDATE lesson_deliveries SET status=?,last_error=?,updated_at=?,attempts=attempts+?,
  applied_at=CASE WHEN ?='applied' THEN ? ELSE applied_at END WHERE booking_id=?`)
  .run(status,error,at,attempt?1:0,status,at,bookingId);
}

async function liveContext():Promise<DeliveryContext|null> {
 const {nativeApprovalContext,googleApprovalSheet,runNativeGameApprovals}=await import('./approval-google.ts');
 const ctx=await nativeApprovalContext();
 if(!ctx)return null;
 return {workspace:ctx.indexId,sheet:googleApprovalSheet(ctx.api,ctx.indexId),sync:()=>runNativeGameApprovals({api:async()=>ctx,wait:true})};
}

const inFlight=new Map<number,Promise<LessonDelivery|null>>();
export function activeLessonDelivery(bookingId: number) {
 return inFlight.get(bookingId);
}
/**
 * Runs (or retries) the booking's recorded delivery. Never throws: the outcome is the stored row. A concurrent call for
 * the same booking joins the one in flight. An applied delivery is not re-run unless `force`.
 */
export function deliverLesson(bookingId:number,deps:DeliveryDeps={},retryRevision?:string):Promise<LessonDelivery|null> {
 const selected=lessonDelivery(bookingId);
 if(retryRevision!==undefined&&(!selected||deliveryRevision(selected)!==retryRevision))throw new ReportConflict();
 const current=inFlight.get(bookingId);
 if(current)return current;
 const run=(async()=>{
  const delivery=lessonDelivery(bookingId);
  if(!delivery)return null;
  if(!(deps.enabled??studentDeliveryEnabled)()){
   if(delivery.status!=='applied')setStatus(bookingId,'disabled',null);
   return lessonDelivery(bookingId);
  }
  if(delivery.status==='applied'&&!deps.force)return delivery;
  if(!delivery.materials.length){setStatus(bookingId,'applied',null);return lessonDelivery(bookingId);}
  if(!deps.practiceRecovery)setStatus(bookingId,'pending',null,true);
  try{
   const booking=bookingForReport(bookingId);
   if(!booking||booking.status!=='confirmed')fail('lesson_unavailable');
   const revision=deliveryRevision(delivery);
   const assertCurrent=()=>{
    assertDeliveryCurrent(bookingId,delivery.releaseId,revision);
    if(bookingForReport(bookingId)?.student_id!==booking.student_id)throw Error('report_approval_changed');
   };
   assertCurrent();
   await recheckPracticeHomework(delivery.releaseId,assertCurrent,deps.practice?.readDoc,
    delivery.materials.some(material=>material.kind==='homework'&&material.nativeReviewRequired));
   try{checkPracticeCoverage(booking!,delivery.materials);}catch{
    const state=coveragePractice(delivery.releaseId);
    if(state?.state!=='approved'){
     const job=getNativeLessonJob(bookingId)!;
     await prepareCoveragePractice({bookingId,releaseId:delivery.releaseId,parent:(job.snapshot as any).authored.bundle,covered:[...practiceCoverage(booking!).covered],diagnosticObjectiveIds:delivery.materials[0]?.diagnosticObjectiveIds??[],
      subject:job.snapshot.subject??'',level:job.snapshot.level??'',originalReceipt:job.bundle as NativeBundleReceipt,reviewExistingHomework:delivery.materials.some(m=>m.nativeReviewRequired),recovery:deps.practiceRecovery,tutorRetry:retryRevision!==undefined,assertCurrent},deps.practice);
     fail('practice_review_required');
    }
   }
   const ctx=await(deps.context??liveContext)();
   if(!ctx)fail('workspace_unavailable');
   const {grids}=await ctx!.sheet.read();
   if(!(deps.enabled??studentDeliveryEnabled)()){
    setStatus(bookingId,'disabled',null);
    return lessonDelivery(bookingId);
   }
   assertCurrent();
   authorizeReport(ctx!.workspace,grids,booking!,delivery);
   const result=await ctx!.sync();
   const missing=undelivered(delivery,result,grids,booking!);
   setStatus(bookingId,missing.length?'failed':'applied',missing.length?missing.join('; ').slice(0,500):null);
  }catch(e){
   const code=safeCode(e);
   inTransaction(()=>{
    const current=lessonDelivery(bookingId);
    if(!current||current.status==='applied'||deliveryRevision(current)!==deliveryRevision(delivery))return;
    if(['practice_in_progress','practice_lease_lost'].includes(code)){
     const state=coveragePractice(delivery.releaseId)?.state;
     if(state!=='preparing'&&current.status!=='pending')return;
     if(state==='review'){setStatus(bookingId,'failed','practice_review_required');return;}
    }
    setStatus(bookingId,'failed',code);
   },'immediate');
  }
  return lessonDelivery(bookingId);
 })();
 inFlight.set(bookingId,run);
 return run.finally(()=>inFlight.delete(bookingId));
}
