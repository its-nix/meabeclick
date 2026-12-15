import { BOOKING_ASSIGNED_TEACHER, BOOKING_TEACHER_SCOPE } from '../booking-scope.ts';
import { handle, inTransaction } from '../db.ts';
import {commitNativePreparation} from './persistence.ts';
import type {CompiledMemory} from '../student-memory/index.ts';
import {nativeAuthoringContext,preparationBriefForBooking,type PreparationBrief} from './preparation-brief.ts';

export type NativeLessonState = 'queued' | 'preparing' | 'needs-preparation' | 'review' | 'failed' | 'cancelled';
export interface NativeLessonSnapshot {
 bookingId: number; studentId: number; enrollmentId: number | null; teacherId: number | null;
 subject: string | null; level: string | null; start: string; durationMin: number | null;
 brief?:PreparationBrief;
 studentMemory?:CompiledMemory;
}
export interface NativeLessonJob {
 id: number; bookingId: number; studentId: number; state: NativeLessonState;
 snapshot: NativeLessonSnapshot; attempts: number; leaseUntil: string | null;
 retryAt: string | null; errorCode: string | null; reason: string | null;
 bundle: unknown | null; createdAt: string; updatedAt: string;
}
function decode(row: Record<string, unknown> | undefined): NativeLessonJob | null {
 if (!row) return null;
 return {id:Number(row.id), bookingId:Number(row.booking_id),studentId:Number(row.student_id),
 state:row.state as NativeLessonState,snapshot:JSON.parse(String(row.snapshot)),attempts:Number(row.attempts),
 leaseUntil:row.lease_until as string|null,retryAt:row.retry_at as string|null,errorCode:row.error_code as string|null,
 reason:row.reason as string|null,bundle:row.bundle ? JSON.parse(String(row.bundle)):null,
 createdAt:String(row.created_at),updatedAt:String(row.updated_at)};
}
export function getNativeLessonJob(bookingId: number, teacherId: number | null = null): NativeLessonJob | null {
 return decode(handle().prepare(`SELECT j.* FROM native_lesson_jobs j
 JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
 WHERE j.booking_id=? AND ${BOOKING_TEACHER_SCOPE}`).get(bookingId,teacherId,teacherId));
}
/** Snapshot keys enqueue writes. A snapshot with any other key holds authored or tutor-review state. */
const ENQUEUED_SNAPSHOT_KEYS=new Set(['bookingId','studentId','enrollmentId','teacherId','subject','level','start','durationMin','brief']);
function snapshotForBooking(input:{bookingId:number;studentId:number},pinnedQuiz?:PreparationBrief['questionnaire']){
 const row=handle().prepare(`SELECT b.id,b.student_id,b.enrollment_id,b.teacher_id,b.start,b.duration,b.status,e.subject,e.level
 FROM bookings_v2 b LEFT JOIN enrollments e ON e.id=b.enrollment_id AND e.student_id=b.student_id
 WHERE b.id=? AND b.student_id=?`).get(input.bookingId,input.studentId);
 if (!row) throw new Error('native lesson booking ownership mismatch');
 const brief=preparationBriefForBooking(input);
 // A retry can refresh other evidence. Keep the quiz from the first claim if its exact version still resolves.
 if(pinnedQuiz?.questionnaire.version===3&&brief.questionnaire?.questionnaire.version===3
  &&brief.questionnaire.evidenceHash===pinnedQuiz.evidenceHash)brief.questionnaire=pinnedQuiz;
 const snapshot: NativeLessonSnapshot={bookingId:input.bookingId,studentId:input.studentId,
 enrollmentId:row.enrollment_id as number|null,teacherId:row.teacher_id as number|null,
 subject:row.subject as string|null ?? null,level:row.level as string|null ?? null,
 start:String(row.start),durationMin:row.duration as number|null,brief};
 return {snapshot,status:String(row.status)};
}
export function enqueueNativeLesson(input: {bookingId: number; studentId: number}): NativeLessonJob {
 const db=handle();
 const {snapshot,status}=snapshotForBooking(input);
 const now=new Date().toISOString();
 db.prepare(`INSERT INTO native_lesson_jobs (booking_id,student_id,state,snapshot,created_at,updated_at)
 VALUES (?,?,?,?,?,?) ON CONFLICT(booking_id) DO NOTHING`).run(input.bookingId,input.studentId,
 status==='confirmed'?'queued':'cancelled',JSON.stringify(snapshot),now,now);
 return getNativeLessonJob(input.bookingId)!;
}
/** Hours before a lesson starts that its preparation may be claimed (NATIVE_PREP_HORIZON_HOURS, default 72).
 * A weekly series is booked at once; later occurrences wait so they are prepared from then-current evidence. */
export function nativePreparationHorizonHours(): number {
 const hours=Number(process.env.NATIVE_PREP_HORIZON_HOURS);
 return Number.isFinite(hours)&&hours>0?hours:72;
}
export function nativeQuestionnaireGraceDays(): number {
 const setting=process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES?.trim();
 const minutes=setting?Number(setting):30;
 return (Number.isFinite(minutes)&&minutes>=0?minutes:30)/(24*60);
}
/** A short-notice booking still waits this long for quiz answers, within the grace (Lior, 2026-12-15). */
const NATIVE_QUESTIONNAIRE_SHORT_NOTICE_MINUTES=10;
// The hold ends at the grace or 25 h 40 min before the lesson, whichever comes first, but never
// before the short-notice wait. A grace of 0 turns the hold off.
// W1 has no row before generation. A reservation is unfinished (generation_started_at,
// or the legacy in-progress result). A displayed fallback can retain that result even
// after generation finishes, and its unanswered questions still count. Answers, skipped
// results and completed results without questions are terminal. W1 has no separate
// persisted family-decline action.
export const NATIVE_QUESTIONNAIRE_HOLD_UNTIL_SQL=`CASE WHEN NOT EXISTS (
 SELECT 1 FROM booking_questionnaires q WHERE q.booking_id=j.booking_id AND q.student_id=j.student_id
 AND (q.answers_json IS NOT NULL OR q.answered_at IS NOT NULL OR (
  CASE WHEN json_valid(q.result_json) THEN json_extract(q.result_json,'$.source')='skipped' OR (
   json_extract(q.result_json,'$.version') IS NOT 3
   AND COALESCE(json_array_length(q.result_json,'$.questions'),0)=0
   AND (q.generation_finished_at IS NOT NULL OR
    (q.generation_started_at IS NULL AND json_extract(q.result_json,'$.failure') IS NOT 'in-progress'))
  ) ELSE 1 END
 ))
 ) THEN COALESCE(MIN(julianday(b.at)+NULLIF(?,0),MAX(julianday(b.start)-(24*60+100)/1440.0,julianday(b.at)+${NATIVE_QUESTIONNAIRE_SHORT_NOTICE_MINUTES}/1440.0)),0) ELSE 0 END`;
/** Re-read evidence for a claimed job that nobody has authored yet. Tutor-entered context is
 * kept verbatim; authored, publishing or reviewed jobs are never touched. */
function refreshClaimedSnapshot(job: NativeLessonJob): NativeLessonJob {
 if (job.bundle!=null||Object.keys(job.snapshot).some(key=>!ENQUEUED_SNAPSHOT_KEYS.has(key))) return job;
 const old=job.snapshot.brief;
 const fresh=snapshotForBooking(job,job.attempts>1?old?.questionnaire:undefined).snapshot;
 if (old?.readiness==='tutor-reported') {
  fresh.brief={...fresh.brief!,topic:old.topic,request:old.request,priorKnowledge:old.priorKnowledge,readiness:old.readiness,
   missing:fresh.brief!.missing.filter(key=>key!=='topic'&&key!=='readiness')};
 }
 const updated=decode(handle().prepare(`UPDATE native_lesson_jobs SET snapshot=?,updated_at=? WHERE id=? AND attempts=?
 AND state='preparing' AND bundle IS NULL RETURNING *`)
 .get(JSON.stringify(fresh),new Date().toISOString(),job.id,job.attempts));
 return updated??job;
}
const MAX_RETRY_FAILURES=3;
const MAX_LEASE_EXPIRIES=3;
const MAX_QUOTA_WAITS=8;
/** Claims the next item inside the preparation horizon, recovers expired leases and refreshes
 * evidence in the same transaction. In production the lesson worker is the caller and renews
 * this lease while running. */
export function claimNativeLessonJob(input: {bookingId?: number; leaseMs?: number} = {}): NativeLessonJob | null {
 const horizonDays=nativePreparationHorizonHours()/24;
 const leaseMs=input.leaseMs ?? 10*60_000;
 if (!Number.isFinite(leaseMs) || leaseMs<=0) throw new Error('invalid native lesson lease');
 function claimNext(){
  const now=new Date().toISOString();
  // Review-only rechecks recover through their own path.
  handle().prepare(`UPDATE native_lesson_jobs SET state='failed',error_code='native_lease_expired',
  lease_expiries=lease_expiries+1,lease_until=NULL,retry_at=NULL,updated_at=?
  WHERE state='preparing' AND lease_until<=? AND lease_expiries>=?
  AND json_type(snapshot,'$.reviewRecheck') IS NULL AND (? IS NULL OR booking_id=?)
  AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=native_lesson_jobs.booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`)
  .run(now,now,MAX_LEASE_EXPIRIES-1,input.bookingId??null,input.bookingId??null);
  const claimed=decode(handle().prepare(`UPDATE native_lesson_jobs SET state='preparing',attempts=attempts+1,
  lease_expiries=lease_expiries+CASE WHEN state='preparing' THEN 1 ELSE 0 END,
  lease_until=?,retry_at=NULL,updated_at=? WHERE id=(
  SELECT j.id FROM native_lesson_jobs j JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
  WHERE b.status='confirmed' AND json_type(j.snapshot,'$.reviewRecheck') IS NULL AND (? IS NULL OR j.booking_id=?)
  AND julianday(b.start)<=julianday(?)+?
  AND NOT EXISTS (SELECT 1 FROM native_lesson_jobs active
  WHERE active.student_id=j.student_id AND active.id<>j.id
  AND active.state='preparing' AND active.lease_until>?)
  AND ((j.state='queued' AND ${NATIVE_QUESTIONNAIRE_HOLD_UNTIL_SQL}<=julianday(?))
  OR (j.state='failed' AND j.retry_at IS NOT NULL AND j.retry_at<=?)
  OR (j.state='preparing' AND j.lease_until<=? AND j.lease_expiries<?)) ORDER BY julianday(b.start),j.id LIMIT 1) RETURNING *`)
  .get(new Date(Date.now()+leaseMs).toISOString(),now,input.bookingId??null,input.bookingId??null,now,horizonDays,now,
   nativeQuestionnaireGraceDays(),now,now,now,MAX_LEASE_EXPIRIES-1));
  if(!claimed)return null;
  try{return refreshClaimedSnapshot(claimed);}
  catch{
   // Still in the claiming write transaction. Fence against the lease we just acquired.
   const failed=recordFailure({bookingId:claimed.bookingId,attempt:claimed.attempts,code:'native_evidence_refresh',retryable:true},now);
   if(!failed)throw Error('native_claim_lost');
   return 'refresh-failed' as const;
  }
 }
 for(;;){
  const result=inTransaction(claimNext);
  if(result!=='refresh-failed')return result;
  if(input.bookingId!==undefined)return null;
 }
}
/** Only the live ordinary attempt can extend its lease. Expired leases cannot be revived. */
export function renewNativeLessonLease(job:Pick<NativeLessonJob,'id'|'attempts'>,leaseUntil:string):boolean{
 const now=new Date().toISOString();
 return handle().prepare(`UPDATE native_lesson_jobs SET lease_until=? WHERE id=? AND attempts=?
 AND state='preparing' AND lease_until>? AND lease_until<? AND json_type(snapshot,'$.reviewRecheck') IS NULL
 AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`)
 .run(leaseUntil,job.id,job.attempts,now,leaseUntil).changes===1;
}
/** Only the current unexpired worker may store a review draft. Never releases to a student. */
export function finishNativeLessonJob(input: {
 bookingId:number; attempt:number; state:'review'|'needs-preparation'; bundle?:unknown; reason?:string;
}): NativeLessonJob | null {
 const now=new Date().toISOString();
 return decode(handle().prepare(`UPDATE native_lesson_jobs SET state=?,bundle=COALESCE(?,bundle),reason=?,error_code=NULL,
 lease_until=NULL,retry_at=NULL,updated_at=? WHERE booking_id=? AND attempts=? AND state='preparing'
 AND lease_until>? AND EXISTS (SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed') RETURNING *`)
 .get(input.state,input.bundle==null?null:JSON.stringify(input.bundle),input.reason??null,now,input.bookingId,input.attempt,now));
}
/** Seal acknowledged Drive IDs before Sheets writes; retries must reuse them across renderer upgrades. */
export function cacheNativePublication(input:{bookingId:number;attempt:number;publication:unknown}):NativeLessonJob|null{
 const now=new Date().toISOString();
 return decode(handle().prepare(`UPDATE native_lesson_jobs SET bundle=?,updated_at=?
 WHERE booking_id=? AND attempts=? AND state='preparing' AND lease_until>?
 AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed') RETURNING *`)
 .get(JSON.stringify({pendingPublication:input.publication}),now,input.bookingId,input.attempt,now));
}
/** Persist a safe error code, not upstream bodies that might contain private source material. */
export function failNativeLessonJob(input: {bookingId:number;attempt:number;code:string;retryable?:boolean;quota?:{reset:string|null;lessonStart:string}}): NativeLessonJob | null {
 return commitNativePreparation(()=>recordFailure(input,new Date().toISOString()));
}
function recordFailure(input:{bookingId:number;attempt:number;code:string;retryable?:boolean;quota?:{reset:string|null;lessonStart:string}},now:string): NativeLessonJob | null {
 if (!/^[a-z0-9_-]{1,80}$/.test(input.code)) throw new Error('invalid native lesson error code');
 const time=Date.parse(now);
 const row=handle().prepare(`SELECT retry_failures,quota_waits,json_type(snapshot,'$.reviewRecheck') IS NOT NULL AS review_recheck FROM native_lesson_jobs
  WHERE booking_id=? AND attempts=? AND state='preparing' AND lease_until>?`).get(input.bookingId,input.attempt,now);
 if(!row)return null;
 const quota=input.quota;
 const reset=Date.parse(quota?.reset??'');
 const providerWait=!!quota&&reset>time;
 const retryable=Boolean(quota||input.retryable);
 const failures=Number(row.retry_failures)+Number(retryable&&!providerWait&&!row.review_recheck);
 // Review-only rechecks retain their historical backoff and stay out of the ordinary queue.
 const retryOrdinal=row.review_recheck?input.attempt:failures;
 const quotaWaits=Number(row.quota_waits);
 let next:number|undefined;
 if(providerWait){if(row.review_recheck||quotaWaits<MAX_QUOTA_WAITS)next=reset;}
 else if(retryable&&retryOrdinal<MAX_RETRY_FAILURES)next=time+60_000*2**(retryOrdinal-1);
 // Both provider-directed and fallback retries must still be useful for this lesson.
 const retryAt=next!==undefined&&(!quota||next<Date.parse(quota.lessonStart))?new Date(next).toISOString():null;
 // A refresh failure must release its lease even if snapshot writes are failing.
 const repairUpdate=input.code==='engine-quota' ? `snapshot=CASE WHEN bundle IS NULL
 AND json_extract(snapshot,'$.reviewRepair.parentVersion')=json_extract(snapshot,'$.authored.version')
 THEN json_remove(snapshot,'$.reviewRepair') ELSE snapshot END,` : '';
 const waits=quotaWaits+Number(providerWait&&retryAt!==null&&!row.review_recheck);
 return decode(handle().prepare(`UPDATE native_lesson_jobs SET state='failed',error_code=?,retry_at=?,retry_failures=?,quota_waits=?,lease_until=NULL,
 ${repairUpdate} updated_at=? WHERE booking_id=? AND attempts=? AND state='preparing' AND lease_until>?
 AND EXISTS (SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed') RETURNING *`)
 .get(input.code,retryAt,failures,waits,now,input.bookingId,input.attempt,now));
}
export function listNativeLessonJobs(input: {studentId?: number; teacherId?: number | null} = {}): NativeLessonJob[] {
 return handle().prepare(`SELECT j.* FROM native_lesson_jobs j
 JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
 WHERE (? IS NULL OR j.student_id=?)
 AND ${BOOKING_TEACHER_SCOPE}
 ORDER BY j.id DESC`)
 .all(input.studentId??null,input.studentId??null,input.teacherId??null,input.teacherId??null).map(row=>decode(row)!);
}
/** Booking has already succeeded. Preparation failure must never roll it back. */
export function enqueueNativeLessonForBooking(input: {bookingId:number;studentId:number}): NativeLessonJob | null {
 try { return enqueueNativeLesson(input); }
 catch { return null; }
}
/** Recover missed enqueues, including lessons already started. Migration 040 records
 * the activation boundary atomically; booking `at` is its server-written creation
 * time. Include every upcoming confirmed lesson regardless of booking age, plus
 * post-activation bookings whose start passed before recovery. Exclude only
 * pre-activation past history. Recovered jobs use available booking evidence or optional tutor context.
 * Recovered jobs keep their identity (one per booking) and, like every job, are only
 * claimable inside the preparation horizon, where their evidence is re-read. */
export function reconcileNativeLessonJobs(): number {
 const rows=handle().prepare(`SELECT b.id,b.student_id FROM bookings_v2 b
 LEFT JOIN native_lesson_jobs j ON j.booking_id=b.id
 WHERE b.status='confirmed'
 AND (julianday(b.start) >= julianday(?) OR b.at >= (SELECT applied_at FROM schema_version WHERE version=40))
 AND j.id IS NULL ORDER BY b.id`).all(new Date().toISOString());
 let recovered=0;
 for (const row of rows) {
  if (enqueueNativeLessonForBooking({bookingId:Number(row.id),studentId:Number(row.student_id)})) recovered++;
 }
 // Late family evidence may arrive after the first worker drain. Only untouched
 // missing-brief pauses may wake; normal claim-time refresh remains authoritative.
 const waiting=handle().prepare(`SELECT j.* FROM native_lesson_jobs j JOIN bookings_v2 b
 ON b.id=j.booking_id AND b.student_id=j.student_id WHERE j.state='needs-preparation'
 AND j.reason='missing_brief' AND j.bundle IS NULL AND j.attempts<3 AND b.status='confirmed'
 AND julianday(b.start)>julianday(?) AND julianday(b.start)<=julianday(?)+? ORDER BY j.id`)
 .all(new Date().toISOString(),new Date().toISOString(),nativePreparationHorizonHours()/24);
 for(const row of waiting){
  try{
   const job=decode(row)!;
   if(Object.keys(job.snapshot).some(key=>!ENQUEUED_SNAPSHOT_KEYS.has(key))||job.snapshot.brief?.readiness==='tutor-reported')continue;
   recovered+=commitNativePreparation(()=>{
    if(!nativeLessonBookingCurrent(job)||!nativePreparationUnreleased(job))return 0;
    const teacher=nativeLessonEffectiveTeacher(job);
    const fresh=snapshotForBooking(job,job.attempts>0?job.snapshot.brief?.questionnaire:undefined).snapshot;
    if(!nativeAuthoringContext(fresh.brief)||!nativeLessonBookingCurrent(job)
     ||nativeLessonEffectiveTeacher(job)!==teacher||!nativePreparationUnreleased(job))return 0;
    const now=new Date().toISOString();
    return Number(handle().prepare(`UPDATE native_lesson_jobs SET snapshot=?,state='queued',reason=NULL,updated_at=?
     WHERE id=? AND state='needs-preparation' AND reason='missing_brief' AND bundle IS NULL AND snapshot=?
     AND attempts=? AND attempts<3 AND lease_until IS NULL AND retry_at IS NULL
     AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=native_lesson_jobs.booking_id
      AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed'
      AND julianday(b.start)>julianday(?) AND julianday(b.start)<=julianday(?)+?)`)
     .run(JSON.stringify(fresh),now,job.id,String(row.snapshot),job.attempts,now,now,nativePreparationHorizonHours()/24).changes);
   });
  }catch{/* Leave unreadable or contended evidence paused for the next reconciliation. */}
 }
 return recovered;
}

export function nativeLessonEffectiveTeacher(job:NativeLessonJob):number|null{
 const row=handle().prepare(`SELECT ${BOOKING_ASSIGNED_TEACHER} AS teacher FROM bookings_v2 b WHERE b.id=? AND b.student_id=?`).get(job.bookingId,job.studentId);
 return row?.teacher==null?null:Number(row.teacher);
}
/** Fence booking identity changes at worker boundaries, including after external awaits. */
export function nativeLessonBookingCurrent(job:NativeLessonJob):boolean{
 const s=job.snapshot;
 if(s.bookingId!==job.bookingId||s.studentId!==job.studentId)return false;
 return !!handle().prepare(`SELECT 1 FROM bookings_v2 b
 LEFT JOIN enrollments e ON e.id=b.enrollment_id AND e.student_id=b.student_id
 WHERE b.id=? AND b.status='confirmed' AND b.student_id=? AND b.enrollment_id IS ? AND b.teacher_id IS ?
 AND b.start=? AND b.duration IS ? AND e.subject IS ? AND e.level IS ?`)
 .get(job.bookingId,job.studentId,s.enrollmentId,s.teacherId,s.start,s.durationMin,s.subject,s.level);
}
/** Reviews may only be saved before publication, approval or assignment. */
export function nativePreparationUnreleased(job:NativeLessonJob):boolean{
 return !!handle().prepare(`SELECT 1 FROM native_lesson_jobs j WHERE j.id=?
 AND j.bundle IS NULL AND j.approved_release_id IS NULL AND j.approved_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM native_games g WHERE g.booking_id=j.booking_id)
 AND NOT EXISTS(SELECT 1 FROM report_material_authorizations a WHERE a.booking_id=j.booking_id)
 AND NOT EXISTS(SELECT 1 FROM lesson_deliveries l WHERE l.booking_id=j.booking_id)
 AND NOT EXISTS(SELECT 1 FROM native_homework_delivery d WHERE d.material_id='native-'||j.id||'-homework')`).get(job.id);
}
