import {handle,inTransaction} from '../db.ts';
import {BOOKING_TEACHER_SCOPE} from '../booking-scope.ts';
import {getNativeLessonJob,type NativeLessonJob} from './jobs.ts';
import {nativeAuthoringContext,preparationBriefForBooking} from './preparation-brief.ts';

const OPEN_STATES=['queued','needs-preparation','failed'];
const INTERRUPTED_FAILURES=['native_lease_expired','native_lease_timeout'];
const RESUMABLE_INFRASTRUCTURE_FAILURES=[
 'native_preparation_failed','paused','quota','disconnected','api_setup','authorization',
 'engine-quota','engine-auth','engine-missing','engine-timeout','engine-failed',
];
/** Subject, level and duration come from the confirmed booking; only the lesson goal and prior knowledge are tutor input. */
export function nativePreparationOpen(job:Pick<NativeLessonJob,'state'|'snapshot'>):boolean{
 const brief=job.snapshot.brief;
 return OPEN_STATES.includes(job.state)&&!!brief&&brief.missing.every(k=>['topic','readiness'].includes(k));
}

export function nativePreparationCanRetry(job:Pick<NativeLessonJob,'state'|'snapshot'|'errorCode'|'retryAt'>):boolean{
 const authored=(job.snapshot as typeof job.snapshot&{authored?:unknown}).authored;
 return job.state==='failed'&&job.retryAt===null&&!Object.hasOwn(job.snapshot,'reviewRecheck')&&!!nativeAuthoringContext(job.snapshot.brief)
  &&(INTERRUPTED_FAILURES.includes(job.errorCode??'')||(RESUMABLE_INFRASTRUCTURE_FAILURES.includes(job.errorCode??'')
   &&!!authored&&typeof authored==='object'&&!Array.isArray(authored)));
}

/** Retry terminal preparation from the saved work. The attempt fence stays monotonic. */
export function retryNativePreparation(input:{bookingId:number;studentId:number;teacherId:number|null}){
 return inTransaction(()=>{
  const job=getNativeLessonJob(input.bookingId,input.teacherId);
  if(!job||job.studentId!==input.studentId||!nativePreparationCanRetry(job))throw Error('state');
  const r=handle().prepare(`UPDATE native_lesson_jobs
   SET state='queued',reason=NULL,error_code=NULL,retry_at=NULL,lease_until=NULL,lease_expiries=0,retry_failures=0,quota_waits=0,updated_at=?
   WHERE booking_id=? AND student_id=? AND state='failed' AND retry_at IS NULL
   AND (error_code IN (?,?) OR (json_type(snapshot,'$.authored')='object'
    AND error_code IN (${RESUMABLE_INFRASTRUCTURE_FAILURES.map(()=>'?').join(',')})))
   AND json_type(snapshot,'$.reviewRecheck') IS NULL
   AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id
    AND b.status='confirmed' AND ${BOOKING_TEACHER_SCOPE})`)
   .run(new Date().toISOString(),input.bookingId,input.studentId,...INTERRUPTED_FAILURES,...RESUMABLE_INFRASTRUCTURE_FAILURES,input.teacherId,input.teacherId);
  if(!r.changes)throw Error('state');
  return getNativeLessonJob(input.bookingId,input.teacherId)!;
 },'immediate');
}

/** Tutor supplies the missing teaching facts; level and booking identity come from storage. */
export function bindNativePreparation(input:{bookingId:number;studentId:number;request:unknown;priorKnowledge:unknown}){
 const request=typeof input.request==='string'?input.request.trim():'';
 const priorKnowledge=typeof input.priorKnowledge==='string'?input.priorKnowledge.trim():'';
 if(request.length<3||request.length>1500||priorKnowledge.length<3||priorKnowledge.length>1500)throw Error('preparation_fields');
 return inTransaction(()=>{
  const job=getNativeLessonJob(input.bookingId);
  if(!job||job.studentId!==input.studentId)throw Error('ownership');
  if(!OPEN_STATES.includes(job.state))throw Error('state');
  const brief=job.snapshot.brief??preparationBriefForBooking(input);
  if(brief.missing.some(k=>!['topic','readiness'].includes(k)))throw Error('incomplete_booking');
  const updated={...job.snapshot,brief:{...brief,topic:request.slice(0,160),request,priorKnowledge,readiness:'tutor-reported',missing:[]}};
  // A saved generation may already have Drive files or acknowledged Sheets rows.
  // Retry it unchanged; editing it requires a separate versioned replacement.
  if((job.snapshot as any).authored&&(brief.request!==request||brief.priorKnowledge!==priorKnowledge))throw Error('generated_brief_locked');
  const r=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=?,state='queued',reason=NULL,
   lease_expiries=CASE WHEN error_code='native_lease_expired' THEN 0 ELSE lease_expiries END,
   retry_failures=0,quota_waits=0,error_code=NULL,retry_at=NULL,lease_until=NULL,updated_at=?
   WHERE id=? AND state IN ('queued','needs-preparation','failed')
   AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(updated),new Date().toISOString(),job.id);
  if(!r.changes)throw Error('state');return getNativeLessonJob(input.bookingId)!;
 });
}
