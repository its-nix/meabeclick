/**
 * Lesson delivery after a report: the tutor's one report confirmation stands in
 * for the hand edits she used to make in the index Sheet.
 *
 * The report transaction records a delivery intent here
 * (which of the lesson's EXISTING student-audience materials to release), then
 * deliverLesson writes exactly the approval cells the Sheet rules require —
 * Materials review_status/publication_status/release_id and Assignments status
 * — at one Sheet revision, and runs the same approval pass the timer runs
 * (runNativeGameApprovals), so games are copied and the homework Doc is shared
 * by the code that always did it. Nothing here grants access by itself.
 *
 * Owner gate: PRODUCT.md keeps automatic student release blocked until the
 * owner enables it. With NATIVE_STUDENT_DELIVERY_ENABLED off the intent is
 * recorded as 'disabled' and Google is never contacted.
 *
 * Delivery never touches the saved report: it runs after the report's own
 * transaction, and a failure is recorded here for a retry. Re-running is
 * idempotent — cells already holding their value are not written, the
 * approval pass skips an unchanged release, and homework grants are keyed.
 */
import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import { BOOKING_TEACHER_SCOPE } from '../reports/teacher-scope.ts';
import {getNativeLessonJob} from './jobs.ts';
import {nativeReviewNames} from './names.ts';
import {approvedRelease} from './games.ts';
import {driveFileId,assertWritableCells,type ApprovalSheet,type SheetCell} from './approval-sync.ts';
import {ReportConflict} from '../reports/coverage.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport,type BookingRow} from '../reports/store.ts';
import type {WorkspaceCell} from '../../learning/workspace.ts';

export function deliveriesAwaitingRetry(teacherId: number | null, studentId: number | null) {
 return handle().prepare(`
   SELECT b.id AS bookingId, s.name AS studentName, b.start
   FROM lesson_deliveries d JOIN bookings_v2 b ON b.id=d.booking_id
   JOIN students_v2 s ON s.id=b.student_id
   WHERE b.status='confirmed' AND json_array_length(d.materials)>0
     AND (d.status IN ('pending','failed') OR (d.status='disabled' AND ?=1))
     AND ${BOOKING_TEACHER_SCOPE} AND (? IS NULL OR s.id=?)
   ORDER BY b.start DESC, b.id DESC
 `).all(Number(studentDeliveryEnabled()),teacherId,teacherId,studentId,studentId) as
   { bookingId: number; studentName: string; start: string }[];
}

export type DeliveryKind='homework'|'games';
export type DeliveryStatus='pending'|'applied'|'failed'|'disabled';
export interface DeliverableMaterial {materialId:string;kind:DeliveryKind;title:string}
export interface LessonDelivery {
 bookingId:number;reportId:number|null;materials:DeliverableMaterial[];releaseId:string;
 status:DeliveryStatus;lastError:string|null;attempts:number;createdAt:string;updatedAt:string;appliedAt:string|null;
}
/** What a delivery pass needs from Google; tests pass a double. */
export interface DeliveryContext {sheet:ApprovalSheet;sync:()=>Promise<unknown>}
export interface DeliveryDeps {enabled?:()=>boolean;context?:()=>Promise<DeliveryContext|null>;force?:boolean}

export class DeliverySelectionError extends Error {override name='DeliverySelectionError';constructor(){super('delivery_selection');}}

/** The owner gate. Off by default: the tutor's confirmation is recorded, but nothing is released. */
export const studentDeliveryEnabled=()=>process.env.NATIVE_STUDENT_DELIVERY_ENABLED==='true';

const HEX64=/^[a-f0-9]{64}$/;
const now=()=>new Date().toISOString();
const safeCode=(e:unknown)=>String((e as Error)?.message??'error').replace(/[^\w :;,.-]/g,'').slice(0,200)||'error';
const fail=(code:string):never=>{throw new Error(code);};

/**
 * The lesson's student-audience materials, by the stable ids the worker registered (register.ts): the question-only
 * homework Doc and, when the lesson has games, the games file. The tutor deck (speaker notes and solution keys), the
 * notes Doc and the review activities are staff rows and are never offered.
 */
export function deliverableMaterials(booking:BookingRow):DeliverableMaterial[] {
 const bundle=nativeReportBundle(booking);
 if(!bundle)return [];
 const authored=(getNativeLessonJob(booking.id)?.snapshot as {authored?:{bundle?:{title?:unknown;games?:unknown}}}|undefined)?.authored?.bundle;
 const title=typeof authored?.title==='string'&&authored.title.trim()?authored.title:'';
 const games=Array.isArray(authored?.games)?authored.games.length:0;
 const prefix=`native-${bundle.jobId}`;
 return [
  {materialId:`${prefix}-homework`,kind:'homework',title:title?nativeReviewNames(title,false).homework.replace(/^\d+\s+/,''):'שיעורי בית'},
  ...(games?[{materialId:`${prefix}-games-file`,kind:'games' as const,title:`משחקי תרגול (${games})`}]:[]),
 ];
}

function decode(row:Record<string,unknown>|undefined):LessonDelivery|null {
 if(!row)return null;
 return {bookingId:Number(row.booking_id),reportId:row.report_id==null?null:Number(row.report_id),
  materials:JSON.parse(String(row.materials)),releaseId:String(row.release_id),status:row.status as DeliveryStatus,
  lastError:row.last_error as string|null,attempts:Number(row.attempts),createdAt:String(row.created_at),
  updatedAt:String(row.updated_at),appliedAt:row.applied_at as string|null};
}
export function lessonDelivery(bookingId:number):LessonDelivery|null {
 return decode(handle().prepare('SELECT * FROM lesson_deliveries WHERE booking_id=?').get(bookingId));
}
/** The shape the tutor's page and the API carry: titles and status, no Drive ids. */
export function publicDelivery(d:LessonDelivery|null) {
 return d?{status:d.status,lastError:d.lastError,materialIds:d.materials.map(m=>m.materialId),
  titles:d.materials.map(m=>m.title),updatedAt:d.updatedAt,appliedAt:d.appliedAt}:null;
}

/** Ids not offered for this booking refuse the whole selection; call it before saving the report so nothing is half-done. */
export function checkDeliverySelection(booking:BookingRow,materialIds:unknown):DeliverableMaterial[] {
 if(!Array.isArray(materialIds)||materialIds.length>10||materialIds.some(id=>typeof id!=='string'))throw new DeliverySelectionError();
 const offered=deliverableMaterials(booking),chosen=new Set(materialIds as string[]);
 if(chosen.size!==materialIds.length||[...chosen].some(id=>!offered.some(m=>m.materialId===id)))throw new DeliverySelectionError();
 return offered.filter(m=>chosen.has(m.materialId));
}

function receiptRelease(bookingId:number,jobId:number,binding:string):string {
 return 'report-'+createHash('sha256').update(JSON.stringify([bookingId,jobId,binding])).digest('hex').slice(0,16);
}

/**
 * Records (or updates) the booking's delivery intent. An already-applied intent keeps its status when the new
 * selection adds nothing; un-selecting a delivered material does not withdraw it (that stays a Sheet edit).
 */
export function recordDeliveryIntent(input:{bookingId:number;reportId:number|null;materialIds:unknown;binding?:unknown}):LessonDelivery|null {
 const booking=bookingForReport(input.bookingId);
 if(!booking)throw new DeliverySelectionError();
 const materials=checkDeliverySelection(booking,input.materialIds);
 const bundle=nativeReportBundle(booking);
 if(input.binding!==undefined && input.binding!==bundle?.binding)throw new ReportConflict();
 const existing=lessonDelivery(booking.id),at=now();
 // No current native lesson means nothing was offered (so nothing chosen): keep whatever was recorded before.
 if(!bundle)return existing;
 const releaseId=receiptRelease(booking.id,bundle.jobId,bundle.binding);
 if(inFlight.has(booking.id)){
  if(existing?.releaseId===releaseId && JSON.stringify(existing.materials)===JSON.stringify(materials))return existing;
  throw new ReportConflict();
 }
 if(existing?.status==='applied'&&existing.releaseId===releaseId&&materials.every(m=>existing.materials.some(e=>e.materialId===m.materialId))){
  handle().prepare('UPDATE lesson_deliveries SET report_id=COALESCE(?,report_id),updated_at=? WHERE booking_id=?').run(input.reportId,at,booking.id);
  return lessonDelivery(booking.id);
 }
 const status:DeliveryStatus=studentDeliveryEnabled()?'pending':'disabled';
 handle().prepare(`INSERT INTO lesson_deliveries (booking_id,report_id,materials,release_id,status,last_error,attempts,created_at,updated_at)
  VALUES (?,?,?,?,?,NULL,0,?,?)
  ON CONFLICT(booking_id) DO UPDATE SET report_id=COALESCE(excluded.report_id,report_id),materials=excluded.materials,release_id=excluded.release_id,applied_at=NULL,
   status=excluded.status,last_error=NULL,updated_at=excluded.updated_at`)
  .run(booking.id,input.reportId,JSON.stringify(materials),releaseId,status,at,at);
 return lessonDelivery(booking.id);
}

function setStatus(bookingId:number,status:DeliveryStatus,error:string|null,attempt=false){
 const at=now();
 handle().prepare(`UPDATE lesson_deliveries SET status=?,last_error=?,updated_at=?,attempts=attempts+?,
  applied_at=CASE WHEN ?='applied' THEN ? ELSE applied_at END WHERE booking_id=?`)
  .run(status,error,at,attempt?1:0,status,at,bookingId);
}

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

/**
 * The cells that release the chosen materials, checked against the same rules the approval pass and homework
 * sharing apply (so a write never "succeeds" without delivering): audience student, the registered kind/provider,
 * not a demo, this student and lesson, a content fingerprint (the homework's must equal the receipt's source hash),
 * and nothing the tutor retired or cancelled. A release id the tutor already set is kept.
 */
export function deliveryCells(grids:Record<string,WorkspaceCell[][]>,input:{booking:BookingRow;delivery:LessonDelivery}):SheetCell[] {
 const bundle=nativeReportBundle(input.booking);
 if(!bundle || receiptRelease(input.booking.id,bundle.jobId,bundle.binding)!==input.delivery.releaseId)fail('lesson_unavailable');
 const M=table(grids,'Materials','material_id'),A=table(grids,'Assignments','assignment_id');
 const student=`student-${input.booking.student_id}`,lesson=`booking-${input.booking.id}`,prefix=`native-${bundle!.jobId}`;
 const cells:SheetCell[]=[];
 const set=(t:'Materials'|'Assignments',T:typeof M,row:number,key:string,value:string)=>{
  if(T.get(row,key)!==value)cells.push({table:t,row,column:T.col(key),key,value});
 };
 for(const m of input.delivery.materials){
  const expected=m.kind==='homework'
   ?{id:`${prefix}-homework`,kind:'homework',provider:'google_docs',assignment:`${prefix}-homework-assignment`}
   :{id:`${prefix}-games-file`,kind:'game',provider:'google_drive',assignment:`${prefix}-games-assignment`};
  if(m.materialId!==expected.id)fail(`material_unknown: ${m.materialId}`);
  const row=M.row(m.materialId);
  if(row===null)fail(`material_missing: ${m.materialId}`);
  const r=row!;
  if(M.get(r,'audience')!=='student')fail(`material_not_student: ${m.materialId}`);
  if(M.get(r,'kind')!==expected.kind||M.get(r,'provider')!==expected.provider||M.get(r,'is_demo').toLowerCase()!=='false'||
     M.get(r,'student_id')!==student)fail(`material_mismatch: ${m.materialId}`);
  const url=M.get(r,'url');
  // The same exact-id reading homework-share applies, so a look-alike id cannot be approved and then silently skipped.
  const docId=url.match(/^https:\/\/docs\.google\.com\/document\/d\/([\w-]{10,200})(?:\/edit)?(?:[?#].*)?$/)?.[1];
  if(m.kind==='homework'?docId!==bundle!.homeworkId:!driveFileId(url))fail(`material_mismatch: ${m.materialId}`);
  const fingerprint=M.get(r,'content_sha256');
  if(!HEX64.test(fingerprint)||(m.kind==='homework'&&fingerprint!==bundle!.sourceHash))fail(`material_fingerprint: ${m.materialId}`);
  if(M.get(r,'review_status')==='retired'||M.get(r,'publication_status')==='retired')fail(`material_retired: ${m.materialId}`);
  const a=A.row(expected.assignment);
  if(a===null)fail(`assignment_missing: ${m.materialId}`);
  if(A.get(a!,'material_id')!==m.materialId||A.get(a!,'student_id')!==student||A.get(a!,'lesson_id')!==lesson||
     A.get(a!,'is_demo').toLowerCase()!=='false')fail(`assignment_mismatch: ${m.materialId}`);
  const status=A.get(a!,'status');
  if(status==='cancelled')fail(`assignment_cancelled: ${m.materialId}`);
  set('Materials',M,r,'review_status','approved');
  set('Materials',M,r,'publication_status','published');
  if(!M.get(r,'release_id'))set('Materials',M,r,'release_id',input.delivery.releaseId);
  if(!['assigned','submitted','reviewed'].includes(status))set('Assignments',A,a!,'status','assigned');
 }
 assertWritableCells(cells);
 return cells;
}

/** Whether the approval pass actually released each material, from the site's own records. */
function undelivered(delivery:LessonDelivery,result:unknown,grids:Record<string,WorkspaceCell[][]>,booking:BookingRow):string[] {
 const materials=table(grids,'Materials','material_id');
 const r=result as {rejections?:{materialId:string;code:string}[];homework?:{problems?:string[];error?:string}|null;error?:string}|null;
 const out:string[]=[];
 for(const m of delivery.materials){
  if(m.kind==='games'){
   const release=approvedRelease(m.materialId),row=materials.row(m.materialId);
   if(row!==null && release && !r?.error && !r?.rejections?.some(x=>x.materialId===m.materialId) &&
      release.releaseId===(materials.get(row,'release_id')||delivery.releaseId) &&
      release.contentSha256===materials.get(row,'content_sha256'))continue;
   out.push(`${m.materialId}: ${r?.rejections?.find(x=>x.materialId===m.materialId)?.code??r?.error??'games_not_approved'}`);
  }else{
   const ready=handle().prepare('SELECT ready FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?').get(m.materialId,booking.student_id,nativeReportBundle(booking)?.homeworkId??'');
   if(r?.homework && !r.homework.error && Number(ready?.ready)===1 && !r.homework.problems?.some(p=>p.startsWith(`${m.materialId}:`)))continue;
   out.push(r?.homework?.problems?.find(p=>p.startsWith(`${m.materialId}:`))??`${m.materialId}: homework_not_shared`);
  }
 }
 return out;
}

async function liveContext():Promise<DeliveryContext|null> {
 const {nativeApprovalContext,googleApprovalSheet,runNativeGameApprovals}=await import('./approval-google.ts');
 const ctx=await nativeApprovalContext();
 if(!ctx)return null;
 return {sheet:googleApprovalSheet(ctx.api,ctx.indexId),sync:()=>runNativeGameApprovals({api:async()=>ctx,wait:true})};
}

const inFlight=new Map<number,Promise<LessonDelivery|null>>();
/**
 * Runs (or retries) the booking's recorded delivery. Never throws: the outcome is the stored row. A concurrent call for
 * the same booking joins the one in flight. An applied delivery is not re-run unless `force`.
 */
export function deliverLesson(bookingId:number,deps:DeliveryDeps={}):Promise<LessonDelivery|null> {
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
  setStatus(bookingId,'pending',null,true);
  try{
   const booking=bookingForReport(bookingId);
   if(!booking||booking.status!=='confirmed')fail('lesson_unavailable');
   const ctx=await(deps.context??liveContext)();
   if(!ctx)fail('workspace_unavailable');
   const {revision,grids}=await ctx!.sheet.read();
   const cells=deliveryCells(grids,{booking:booking!,delivery});
   if(cells.length)await ctx!.sheet.update(cells,revision);
   const result=await ctx!.sync();
   const missing=undelivered(delivery,result,grids,booking!);
   setStatus(bookingId,missing.length?'failed':'applied',missing.length?missing.join('; ').slice(0,500):null);
  }catch(e){
   setStatus(bookingId,'failed',safeCode(e));
  }
  return lessonDelivery(bookingId);
 })();
 inFlight.set(bookingId,run);
 return run.finally(()=>inFlight.delete(bookingId));
}

/** Titles of native homework Docs that reached the student, for the family's "lesson reported" email. */
export function deliveredHomeworkTitles(bookingId:number):string[] {
 const d=lessonDelivery(bookingId);
 return d?.status==='applied'?d.materials.filter(m=>m.kind==='homework').map(m=>m.title):[];
}
