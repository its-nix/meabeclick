import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {BOOKING_TEACHER_SCOPE} from '../booking-scope.ts';
import {decodeCoverage} from '../reports/coverage.ts';
import {coveragePractice,publishedPractice} from './coverage-practice.ts';
import type {HomeworkApproval} from './homework-approval.ts';
import {getNativeLessonJob} from './jobs.ts';
import {nativeReviewNames} from './names.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport,reportForBooking,type BookingRow} from '../reports/store.ts';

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
export class PracticeCoverageError extends Error {override name='PracticeCoverageError';constructor(code='practice_coverage_required'){super(code);}}

export class DeliverySelectionError extends Error {override name='DeliverySelectionError';constructor(){super('delivery_selection');}}

/** The owner gate. Off by default: the tutor's confirmation is recorded, but nothing is released. */
export const studentDeliveryEnabled=()=>process.env.NATIVE_STUDENT_DELIVERY_ENABLED==='true';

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
export function checkPracticeCoverage(booking:BookingRow,materials:DeliverableMaterial[]) {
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

/** Optional wording for the exact homework row bound to this reported receipt. Visibility is decided by the caller. */
export function reportHomeworkTitle(bookingId:number):{id:number;title:string}|null {
 const booking=bookingForReport(bookingId),delivery=lessonDelivery(bookingId);
 if(!booking || !delivery)return null;
 const bundle=nativeReportBundle(booking);
 if(!bundle||!delivery.materials.length)return null;
 try{if(receiptRelease(bookingId,bundle.jobId,bundle.binding,delivery.materials[0]?.diagnosticObjectiveIds)!==delivery.releaseId)return null;}catch{return null;}
 const material=delivery.materials.find(m=>m.kind==='homework' && m.materialId===`native-${bundle.jobId}-homework`);
 if(!material)return null;
 const practice=publishedPractice(booking.id,booking.student_id,delivery.releaseId,material.materialId,'homework')??coveragePractice(delivery.releaseId)?.candidate;
 const row=handle().prepare('SELECT homework_id FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?')
  .get(material.materialId,booking.student_id,practice?.replaceHomework?practice.receipt.homework.id:bundle.homeworkId);
 return row?.homework_id ? {id:Number(row.homework_id),title:material.title} : null;
}
