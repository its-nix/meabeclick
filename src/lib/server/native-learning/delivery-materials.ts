import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {BOOKING_TEACHER_SCOPE} from '../reports/teacher-scope.ts';
import {getNativeLessonJob} from './jobs.ts';
import {nativeReviewNames} from './names.ts';
import {nativeReportBundle} from '../reports/native-source.ts';
import {bookingForReport,type BookingRow} from '../reports/store.ts';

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
export function deliveryRevision(d: LessonDelivery): string {
 return createHash('sha256').update(JSON.stringify([d.bookingId, d.releaseId, d.materials])).digest('hex');
}
/** The shape the tutor's page and the API carry: titles and status, no Drive ids. */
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

export function receiptRelease(bookingId:number,jobId:number,binding:string):string {
 return 'report-'+createHash('sha256').update(JSON.stringify([bookingId,jobId,binding])).digest('hex').slice(0,16);
}

/** Optional wording for the exact homework row bound to this reported receipt. Visibility is decided by the caller. */
export function reportHomeworkTitle(bookingId:number):{id:number;title:string}|null {
 const booking=bookingForReport(bookingId),delivery=lessonDelivery(bookingId);
 if(!booking || !delivery)return null;
 const bundle=nativeReportBundle(booking);
 if(!bundle || receiptRelease(bookingId,bundle.jobId,bundle.binding)!==delivery.releaseId)return null;
 const material=delivery.materials.find(m=>m.kind==='homework' && m.materialId===`native-${bundle.jobId}-homework`);
 if(!material)return null;
 const row=handle().prepare('SELECT homework_id FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?')
  .get(material.materialId,booking.student_id,bundle.homeworkId);
 return row?.homework_id ? {id:Number(row.homework_id),title:material.title} : null;
}
