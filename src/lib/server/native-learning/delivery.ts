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
import type {NativeBundleReceipt} from './bundle.ts';
import {coveragePractice,prepareCoveragePractice,recheckPracticeHomework,type CoveragePracticeDeps} from './coverage-practice.ts';
import {readHomeworkApproval,sameHomeworkApproval,type HomeworkApproval} from './homework-approval.ts';
import {createHash} from 'node:crypto';
import {handle,inTransaction} from '../db.ts';
import { BOOKING_TEACHER_SCOPE } from '../tutor-scope.ts';
import {getNativeLessonJob} from './jobs.ts';
import {nativeReviewNames} from './names.ts';
import {exportGamesFile,gamesFileText} from './games-file.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import {approvedRelease} from './games.ts';
import {driveFileId,type ApprovalSheet} from './approval-sync.ts';
import {ReportConflict,decodeCoverage} from '../reports/coverage.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport,reportForBooking,type BookingRow} from '../reports/store.ts';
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
export interface DeliverableMaterial {materialId:string;kind:DeliveryKind;title:string;objectiveIds:string[]|null;homeworkApproval?:HomeworkApproval;diagnosticObjectiveIds?:string[];nativeReviewRequired?:boolean}
export interface LessonDelivery {
 bookingId:number;reportId:number|null;materials:DeliverableMaterial[];releaseId:string;
 status:DeliveryStatus;lastError:string|null;attempts:number;createdAt:string;updatedAt:string;appliedAt:string|null;
}
/** What a delivery pass needs from Google; tests pass a double. */
export interface DeliveryContext {workspace:string;sheet:ApprovalSheet;sync:()=>Promise<unknown>}
export interface DeliveryDeps {enabled?:()=>boolean;context?:()=>Promise<DeliveryContext|null>;force?:boolean;practice?:CoveragePracticeDeps}

export class PracticeCoverageError extends Error {override name='PracticeCoverageError';constructor(code='practice_coverage_required'){super(code);}}

export class DeliverySelectionError extends Error {override name='DeliverySelectionError';constructor(){super('delivery_selection');}}

/** The owner gate. Off by default: the tutor's confirmation is recorded, but nothing is released. */
export const studentDeliveryEnabled=()=>process.env.NATIVE_STUDENT_DELIVERY_ENABLED==='true';

const HEX64=/^[a-f0-9]{64}$/;
const now=()=>new Date().toISOString();
const safeCode=(e:unknown)=>String((e as Error)?.message??'error').replace(/[^\w :;,.-]/g,'').slice(0,200)||'error';
function fail(code:string):never{throw new Error(code);}

/**
 * The lesson's student-audience materials, by the stable ids the worker registered (register.ts): the question-only
 * homework Doc and, when the lesson has games, the games file. The tutor deck (speaker notes and solution keys), the
 * notes Doc and the review activities are staff rows and are never offered.
 */
export function deliverableMaterials(booking:BookingRow):DeliverableMaterial[] {
 const bundle=nativeReportBundle(booking);
 if(!bundle)return [];
 const authored=(getNativeLessonJob(booking.id)?.snapshot as {authored?:{bundle?:{title?:unknown;homework?:unknown;games?:unknown}}}|undefined)?.authored?.bundle;
 const title=typeof authored?.title==='string'&&authored.title.trim()?authored.title:'';
 const games=Array.isArray(authored?.games)?authored.games.length:0;
 const prefix=`native-${bundle.jobId}`;
 const objectives=(tasks:unknown):string[]|null=>{
  if(!Array.isArray(tasks)||!tasks.length||tasks.some(t=>!t||typeof t.objectiveId!=='string'||!bundle.objectives.some(o=>o.id===t.objectiveId)))return null;
  return [...new Set(tasks.map(t=>t.objectiveId as string))].sort();
 };
 const rounds=Array.isArray(authored?.games)&&authored.games.every(g=>g&&Array.isArray(g.rounds)&&g.rounds.length)
  ?authored.games.flatMap(g=>g.rounds):null;
 return [
  {materialId:`${prefix}-homework`,kind:'homework',objectiveIds:objectives(authored?.homework),title:title?nativeReviewNames(title,false).homework.replace(/^\d+\s+/,''):'שיעורי בית'},
  ...(games?[{materialId:`${prefix}-games-file`,kind:'games' as const,objectiveIds:objectives(rounds),title:`משחקי תרגול (${games})`}]:[]),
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
export function deliveryRevision(d:LessonDelivery):string {return createHash('sha256').update(JSON.stringify([d.bookingId,d.releaseId,d.materials])).digest('hex');}
export function publicDelivery(d:LessonDelivery|null) {
 return d?{revision:deliveryRevision(d),status:d.status,lastError:d.lastError,materialIds:d.materials.map(m=>m.materialId),
  titles:d.materials.map(m=>m.title),updatedAt:d.updatedAt,appliedAt:d.appliedAt}:null;
}

/** Ids not offered for this booking refuse the whole selection; call it before saving the report so nothing is half-done. */
export function checkDeliverySelection(booking:BookingRow,materialIds:unknown):DeliverableMaterial[] {
 if(!Array.isArray(materialIds)||materialIds.length>10||materialIds.some(id=>typeof id!=='string'))throw new DeliverySelectionError();
 const offered=deliverableMaterials(booking),chosen=new Set(materialIds as string[]);
 if(chosen.size!==materialIds.length||[...chosen].some(id=>!offered.some(m=>m.materialId===id)))throw new DeliverySelectionError();
 return offered.filter(m=>chosen.has(m.materialId));
}

/** Only the latest tutor-confirmed objective identities can authorize practice. Free text is not an identity mapping. */
export function practiceCoverage(booking:BookingRow) {
 const report=reportForBooking(booking.id),bundle=nativeReportBundle(booking);
 const row=report?handle().prepare('SELECT id,teaching_coverage FROM lesson_report_notes WHERE report_id=? ORDER BY id DESC LIMIT 1').get(report.id):null;
 const coverage=decodeCoverage(row?.teaching_coverage);
 if(!bundle||coverage?.source!=='native'||coverage.bundle.binding!==bundle.binding||coverage.bundle.authoredVersion!==bundle.authoredVersion)
  throw new PracticeCoverageError();
 const topics=coverage.topics.filter(t=>t.objectiveId).map(t=>[t.objectiveId!,t.covered] as const).sort((a,b)=>a[0].localeCompare(b[0]));
 if(topics.length!==bundle.objectives.length||new Set(topics.map(t=>t[0])).size!==topics.length||topics.some(t=>!bundle.objectives.some(o=>o.id===t[0])))
  throw new PracticeCoverageError();
 // A note-only correction keeps the same coverage epoch; changing coverage and restoring it starts a new one.
 let filing=Number(row!.id);
 for(const prior of handle().prepare('SELECT id,teaching_coverage FROM lesson_report_notes WHERE report_id=? ORDER BY id DESC').all(report!.id)){
  const previous=decodeCoverage(prior.teaching_coverage);
  if(previous?.source!=='native'||previous.bundle.binding!==coverage.bundle.binding||previous.bundle.token!==coverage.bundle.token||JSON.stringify(previous.topics.filter(t=>t.objectiveId).map(t=>[t.objectiveId!,t.covered]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))!==JSON.stringify(topics))break;
  filing=Number(prior.id);
 }
 return {covered:new Set(topics.filter(t=>t[1]).map(t=>t[0])),version:[filing,coverage.bundle.token,topics]};
}
function checkPracticeCoverage(booking:BookingRow,materials:DeliverableMaterial[]) {
 if(!materials.length)return;
 if(materials.some(m=>m.nativeReviewRequired))throw new PracticeCoverageError('practice_native_review_required');
 const {covered}=practiceCoverage(booking);
 if(materials.some(m=>m.diagnosticObjectiveIds?.length))throw new PracticeCoverageError('practice_diagnostic_review_required');
 const offered=deliverableMaterials(booking);
 for(const material of materials){
  const current=offered.find(m=>m.materialId===material.materialId);
  if(!current?.objectiveIds?.length||current.objectiveIds.some(id=>!covered.has(id)))throw new PracticeCoverageError('practice_coverage_mismatch');
 }
}
export function receiptRelease(bookingId:number,jobId:number,binding:string,diagnostic:string[]=[]):string {
 const booking=bookingForReport(bookingId);
 const coverage=booking?practiceCoverage(booking).version:null;
 return 'report-'+createHash('sha256').update(JSON.stringify([bookingId,jobId,binding,coverage,...(diagnostic.length?[diagnostic]:[])])).digest('hex').slice(0,16);
}

export function assertDeliveryCurrent(bookingId:number,releaseId:string){
 const booking=bookingForReport(bookingId),bundle=booking&&nativeReportBundle(booking);
 if(!booking||booking.status!=='confirmed'||!bundle||receiptRelease(bookingId,bundle.jobId,bundle.binding,lessonDelivery(bookingId)?.materials[0]?.diagnosticObjectiveIds)!==releaseId||lessonDelivery(bookingId)?.releaseId!==releaseId)throw Error('report_approval_changed');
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
 }
 // No current native lesson means nothing was offered (so nothing chosen): keep whatever was recorded before.
 if(!bundle)return existing;
 if(materials.length){
  const coverage=practiceCoverage(booking);
  const diagnostic=input.diagnosticObjectiveIds??[];
  if(!Array.isArray(diagnostic)||diagnostic.some(id=>typeof id!=='string'||!bundle.objectives.some(o=>o.id===id))||new Set(diagnostic).size!==diagnostic.length)throw new DeliverySelectionError();
  const ids=[...diagnostic].sort() as string[];
  if(!coverage.covered.size&&!ids.length)throw new PracticeCoverageError('practice_objective_required');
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
function reportTarget(grids:Grids,booking:BookingRow,releaseId:string,m:DeliverableMaterial) {
 const candidate=coveragePractice(releaseId);
 const replacement=candidate?.state==='approved'?candidate.candidate:null;
 const replaced=m.kind==='homework'?replacement?.replaceHomework:replacement?.replaceGames;
 const effective=replaced?{...m,objectiveIds:[...new Set((m.kind==='homework'?replacement!.bundle.homework:replacement!.bundle.games.flatMap(g=>g.rounds)).map(t=>t.objectiveId))]}:m;
 const {covered}=practiceCoverage(booking);
 for(const id of m.diagnosticObjectiveIds??[]){
  if(!replacement||!replaced||!replacement.coverage.diagnosticObjectives.some(o=>o.id===id)||!replacement.docReviews?.length)throw new PracticeCoverageError('practice_diagnostic_review_required');
  covered.add(id);
 }
 if(!effective.objectiveIds?.length||effective.objectiveIds.some(id=>!covered.has(id)))throw new PracticeCoverageError('practice_coverage_mismatch');
 const bundle=nativeReportBundle(booking);
 if(!bundle || receiptRelease(booking.id,bundle.jobId,bundle.binding,m.diagnosticObjectiveIds)!==releaseId)throw Error('lesson_unavailable');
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
  m.kind==='homework'?docId:driveFileId(url),fingerprint,m.homeworkApproval??null,replaced?replacement!.token:null,M.get(r,'review_status'),M.get(r,'publication_status'),sheetRelease,status])).digest('hex');
 return {signature,expectedRelease:sheetRelease||releaseId,expectedFileId:m.kind==='games'?(replaced?replacement!.games!.id:driveFileId(url)):null,expectedFingerprint:replaced&&m.kind==='games'?replacement!.games!.sha256:fingerprint,homeworkApproval:replaced&&m.kind==='homework'?replacement!.homeworkApproval:m.homeworkApproval,apply(){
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

function authorizeReport(workspace:string,grids:Grids,booking:BookingRow,delivery:LessonDelivery) {
 inTransaction(()=>{
  const current=lessonDelivery(booking.id);
  if(!current || current.releaseId!==delivery.releaseId || JSON.stringify(current.materials)!==JSON.stringify(delivery.materials))throw Error('delivery_changed');
  const insert=handle().prepare(`INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature,material)
   VALUES(?,?,?,?,?,?) ON CONFLICT(workspace,material_id) DO UPDATE SET
   receipt_release=excluded.receipt_release,signature=excluded.signature,material=excluded.material,revoked=0
   WHERE booking_id=excluded.booking_id AND (receipt_release<>excluded.receipt_release OR (?=1 AND material<>excluded.material))`);
  for(const material of delivery.materials){
   const target=reportTarget(grids,booking,delivery.releaseId,material);
   insert.run(workspace,material.materialId,booking.id,delivery.releaseId,target.signature,JSON.stringify(material),Number(coveragePractice(delivery.releaseId)?.state==='approved'));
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
  const grids=structuredClone(snapshot.grids),publicationGuards:Record<string,()=>void>={},contentChecks:Record<string,()=>Promise<void>>={};
  for(const grant of grants){
   const booking=bookingForReport(Number(grant.booking_id)),id=String(grant.material_id);
   if(!booking || booking.status!=='confirmed')continue;
   try{
    const material=lessonDelivery(booking.id)?.materials.find(m=>m.materialId===id)??(grant.material?JSON.parse(String(grant.material)) as DeliverableMaterial:null);
    if(!material)continue;
    const target=reportTarget(grids,booking,String(grant.receipt_release),material);
    if(target.signature===grant.signature){
     const released=()=>material.kind==='games'
      ?(()=>{const live=approvedRelease(id);return live?.releaseId===target.expectedRelease&&live.contentSha256===target.expectedFingerprint&&live.fileId===target.expectedFileId&&live.studentId===booking.student_id&&live.bookingId===booking.id;})()
      :Boolean(handle().prepare('SELECT 1 FROM native_homework_documents WHERE material_id=? AND doc_id=? AND student_id=?').get(id,target.homeworkApproval?.docId??nativeReportBundle(booking)?.homeworkId??'',booking.student_id));
     const selected=()=>lessonDelivery(booking.id)?.releaseId===grant.receipt_release&&lessonDelivery(booking.id)?.materials.some(m=>m.materialId===id);
     if(!selected()&&!released()||!studentDeliveryEnabled()&&!released())continue;
     const assertCurrent=()=>{
      const current=bookingForReport(booking.id);
      const active=handle().prepare('SELECT * FROM report_material_authorizations WHERE workspace=? AND material_id=? AND revoked=0').get(workspace,id);
      try{if(!current||current.status!=='confirmed'||current.student_id!==booking.student_id||!active||active.signature!==grant.signature||active.receipt_release!==grant.receipt_release||
       (!selected()&&!released())||(!studentDeliveryEnabled()&&!released())||reportTarget(structuredClone(snapshot.grids),current,String(grant.receipt_release),material).signature!==grant.signature)throw Error('delivery_changed');}catch{throw Error('delivery_changed');}
     };
     if(material.kind==='homework'){
      const approved=target.homeworkApproval;
      if(!approved)continue;
      contentChecks[id]=async()=>{if(!sameHomeworkApproval(approved,await readDoc(approved.docId)))throw Error('homework_content_changed');assertCurrent();};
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
  return {...snapshot,grids,publicationGuards,contentChecks,beforeMaterialPublish:(id:string)=>publicationGuards[id]?.()};
 }};
}

/** Whether the approval pass actually released each material, from the site's own records. */
function undelivered(delivery:LessonDelivery,result:unknown,grids:Record<string,WorkspaceCell[][]>,booking:BookingRow):string[] {
 const materials=table(grids,'Materials','material_id');
 const r=result as {rejections?:{materialId:string;code:string}[];homework?:{problems?:string[];error?:string}|null;error?:string}|null;
 const out:string[]=[];
 const replacement=coveragePractice(delivery.releaseId)?.candidate;
 for(const m of delivery.materials){
  if(m.kind==='games'){
   const release=approvedRelease(m.materialId),row=materials.row(m.materialId);
   if(row!==null && release && !r?.error && !r?.rejections?.some(x=>x.materialId===m.materialId) &&
      release.releaseId===(materials.get(row,'release_id')||delivery.releaseId) &&
      release.contentSha256===(replacement?.replaceGames?replacement.games!.sha256:materials.get(row,'content_sha256')) && release.bookingId===booking.id &&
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

async function liveContext():Promise<DeliveryContext|null> {
 const {nativeApprovalContext,googleApprovalSheet,runNativeGameApprovals}=await import('./approval-google.ts');
 const ctx=await nativeApprovalContext();
 if(!ctx)return null;
 return {workspace:ctx.indexId,sheet:googleApprovalSheet(ctx.api,ctx.indexId),sync:()=>runNativeGameApprovals({api:async()=>ctx,wait:true})};
}

const inFlight=new Map<number,Promise<LessonDelivery|null>>();
export function activeLessonDelivery(bookingId:number){return inFlight.get(bookingId);}
/**
 * Runs (or retries) the booking's recorded delivery. Never throws: the outcome is the stored row. A concurrent call for
 * the same booking joins the one in flight. An applied delivery is not re-run unless `force`.
 */
export function deliverLesson(bookingId:number,deps:DeliveryDeps={},expectedRevision?:string):Promise<LessonDelivery|null> {
 const selected=lessonDelivery(bookingId);
 if(expectedRevision!==undefined&&(!selected||deliveryRevision(selected)!==expectedRevision))throw new ReportConflict();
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
   const assertCurrent=()=>{
    const current=bookingForReport(bookingId),bundle=current&&nativeReportBundle(current);
    if(!current||current.status!=='confirmed'||current.student_id!==booking!.student_id||!bundle||receiptRelease(current.id,bundle.jobId,bundle.binding,delivery.materials[0]?.diagnosticObjectiveIds)!==delivery.releaseId||lessonDelivery(bookingId)?.releaseId!==delivery.releaseId)throw Error('report_approval_changed');
   };
   assertCurrent();
   await recheckPracticeHomework(delivery.releaseId,assertCurrent,deps.practice?.readDoc);
   try{checkPracticeCoverage(booking!,delivery.materials);}catch{
    const state=coveragePractice(delivery.releaseId);
    if(state?.state!=='approved'){
     const job=getNativeLessonJob(bookingId)!;
     await prepareCoveragePractice({bookingId,releaseId:delivery.releaseId,parent:(job.snapshot as any).authored.bundle,covered:[...practiceCoverage(booking!).covered],diagnosticObjectiveIds:delivery.materials[0]?.diagnosticObjectiveIds??[],
      subject:job.snapshot.subject??'',level:job.snapshot.level??'',originalReceipt:job.bundle as NativeBundleReceipt,reviewExistingHomework:delivery.materials.some(m=>m.nativeReviewRequired),assertCurrent},deps.practice);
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
   authorizeReport(ctx!.workspace,grids,booking!,delivery);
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

/** Optional wording for the exact homework row bound to this reported receipt. Visibility is decided by the caller. */
export function reportHomeworkTitle(bookingId:number):{id:number;title:string}|null {
 const booking=bookingForReport(bookingId),delivery=lessonDelivery(bookingId);
 if(!booking || !delivery)return null;
 const bundle=nativeReportBundle(booking);
 if(!bundle||!delivery.materials.length)return null;
 try{if(receiptRelease(bookingId,bundle.jobId,bundle.binding,delivery.materials[0]?.diagnosticObjectiveIds)!==delivery.releaseId)return null;}catch{return null;}
 const material=delivery.materials.find(m=>m.kind==='homework' && m.materialId===`native-${bundle.jobId}-homework`);
 if(!material)return null;
 const row=handle().prepare('SELECT homework_id FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?')
  .get(material.materialId,booking.student_id,coveragePractice(delivery.releaseId)?.candidate?.replaceHomework?coveragePractice(delivery.releaseId)!.candidate!.receipt.homework.id:bundle.homeworkId);
 return row?.homework_id ? {id:Number(row.homework_id),title:material.title} : null;
}
