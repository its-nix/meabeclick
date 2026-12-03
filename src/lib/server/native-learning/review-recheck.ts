import {createHash} from 'node:crypto';
import {currentTutor,type TutorIdentity} from '../auth.ts';
import {handle,inTransaction} from '../db.ts';
import {nativeReviewRules} from '../../learning/deck/review-rules.ts';
import renderer from './renderer-manifest.json' with {type:'json'};
import {traceNative} from './diagnostics.ts';
import {getNativeLessonJob,nativeLessonBookingCurrent,nativeLessonEffectiveTeacher,nativePreparationUnreleased,type NativeLessonJob} from './jobs.ts';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rulesHash=()=>createHash('sha256').update(nativeReviewRules()).digest('hex');
const digest=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
interface Grant {bookingId:number;studentId:number;attempt:3;candidateVersion:string;rendererHash:string;reviewRulesHash:string}
interface Reservation {
 version:1;grant:Grant;reservedAt:string;effectiveTeacher:number|null;immutableHash:string;
 previous:{state:'failed';retryAt:null;leaseUntil:null;updatedAt:string;attempts:number;errorCode:string|null;reason:string|null;validation:unknown;validationBinding:unknown};
 claimedAt?:string;startedAt?:string;
}
function grant():Grant{
 let value:any;try{value=JSON.parse(process.env.NATIVE_REVIEW_RECHECK_GRANT??'');}catch{throw Error('disabled');}
 if(!value||Array.isArray(value)||Object.keys(value).sort().join(',')!=='attempt,bookingId,candidateVersion,rendererHash,reviewRulesHash,studentId'||
  ![value.bookingId,value.studentId].every(n=>Number.isSafeInteger(n)&&n>0)||value.attempt!==3||
  !digest(value.candidateVersion)||value.rendererHash!==renderer.rendererHash||value.reviewRulesHash!==rulesHash())throw Error('disabled');
 return value;
}
function immutableHash(snapshot:any){
 const {validation,validationBinding,validationDiagnostics,reviewRecheck,...retained}=snapshot;
 return hash(retained);
}
function candidateCurrent(job:NativeLessonJob){
 const s=job.snapshot as any,c=s.authored;
 if(!c||!digest(c.version)||c.version!==hash(c.bundle)||!c.model||!digest(c.contextHash)||!digest(c.authoringFingerprint))throw Error('native_review_invalid');
 return c;
}
/** Closed by default: an operational tuple authorizes only this job, content and evidence revision. */
export function reserveNativeReviewRecheck(input:{bookingId:number;studentId:number;attempt:number;candidateVersion:string;rendererHash:string;effectiveTeacher:number|null;tutor:TutorIdentity}):NativeLessonJob{
 const db=handle(),previousTimeout=Number(db.prepare('PRAGMA busy_timeout').get()?.timeout??0);
 // Serialize before reading, so a contender sees the committed reservation
 // rather than trying to upgrade an obsolete deferred read transaction.
 db.exec('PRAGMA busy_timeout=2000');
 try{return inTransaction(()=>{
  if(!currentTutor(input.tutor)||input.tutor.role!=='owner')throw Error('ownership');
  const authorized=grant(),job=getNativeLessonJob(input.bookingId);
  if(!job||input.attempt!==3||job.studentId!==input.studentId||authorized.bookingId!==input.bookingId||authorized.studentId!==input.studentId||
   authorized.candidateVersion!==input.candidateVersion||authorized.rendererHash!==input.rendererHash)throw Error('state');
  const c=candidateCurrent(job),s=job.snapshot as any;
  if(input.effectiveTeacher!==nativeLessonEffectiveTeacher(job)||c.version!==authorized.candidateVersion||!nativeLessonBookingCurrent(job)||!(Date.parse(job.snapshot.start)>Date.now())||!nativePreparationUnreleased(job))throw Error('state');
  if(s.reviewRecheck){
   const r=s.reviewRecheck as Reservation;
   if(hash(r.grant)!==hash(authorized)||r.immutableHash!==immutableHash(s)||r.effectiveTeacher!==nativeLessonEffectiveTeacher(job))throw Error('state');
   if((job.state==='queued'&&job.attempts===3&&!r.claimedAt)||(job.state==='preparing'&&job.attempts===4&&r.claimedAt&&job.leaseUntil&&Date.parse(job.leaseUntil)>Date.now()))return job;
   throw Error('state');
  }
  const report=s.validation,binding=s.validationBinding;
  if(job.state!=='failed'||job.attempts!==3||job.retryAt!==null||job.leaseUntil!==null||job.errorCode!=='native_review_revise'||
   !report||report.status!=='revise'||report.contentHash!==c.version||report.model!==c.model||report.provider!=='openai'||report.session!=='fresh'||
   !binding||binding.version!==1||binding.contentHash!==c.version||binding.evidenceHash!==report.evidenceHash||binding.reviewRulesHash!==report.rulesHash||
   ![binding.rendererHash,binding.contextHash,binding.evidenceHash,binding.reviewRulesHash].every(digest)||binding.rendererHash===authorized.rendererHash)throw Error('state');
  const reservation:Reservation={version:1,grant:authorized,reservedAt:new Date().toISOString(),effectiveTeacher:nativeLessonEffectiveTeacher(job),immutableHash:immutableHash(s),
   previous:{state:'failed',retryAt:null,leaseUntil:null,updatedAt:job.updatedAt,attempts:job.attempts,errorCode:job.errorCode,reason:job.reason,validation:report,validationBinding:binding}};
  const saved=handle().prepare(`UPDATE native_lesson_jobs SET state='queued',snapshot=json_set(snapshot,'$.reviewRecheck',json(?)),updated_at=?
   WHERE id=? AND state='failed' AND attempts=3 AND snapshot=?`).run(JSON.stringify(reservation),reservation.reservedAt,job.id,JSON.stringify(s));
  if(!saved.changes)throw Error('paused');
  return getNativeLessonJob(job.bookingId)!;
 },'immediate');}finally{
  try{db.exec(`PRAGMA busy_timeout=${Number.isSafeInteger(previousTimeout)&&previousTimeout>=0?previousTimeout:0}`);}
  catch(error){traceNative('recheck-reservation','failed',{error});}
 }
}
/** Both creator and reviewer boundaries require the exact reserved cached body and immutable context. */
export function assertNativeReviewRecheck(job:NativeLessonJob,rendererHash=renderer.rendererHash,reviewRulesHash=rulesHash()):Reservation|null{
 const s=job.snapshot as any,r=s.reviewRecheck as Reservation|undefined;
 if(!r)return null;
 const c=candidateCurrent(job);
 if(r.version!==1||r.grant?.attempt!==3||job.attempts!==4||!r.claimedAt||r.grant.bookingId!==job.bookingId||r.grant.studentId!==job.studentId||
  r.grant.candidateVersion!==c.version||r.grant.rendererHash!==rendererHash||r.grant.reviewRulesHash!==reviewRulesHash||rendererHash!==renderer.rendererHash||reviewRulesHash!==rulesHash()||
  r.immutableHash!==immutableHash(s)||!(Date.parse(job.snapshot.start)>Date.now())||!nativeLessonBookingCurrent(job)||r.effectiveTeacher!==nativeLessonEffectiveTeacher(job)||!nativePreparationUnreleased(job))throw Error('native_review_invalid');
 return r;
}
/** A crash consumes the reservation. Even another invocation on the same lease cannot spend again. */
export function startNativeReviewRecheck(job:NativeLessonJob,rendererHash:string,reviewRulesHash:string):boolean{
 if(!assertNativeReviewRecheck(job,rendererHash,reviewRulesHash))return false;
 const saved=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.reviewRecheck.startedAt',?),updated_at=?
  WHERE id=? AND state='preparing' AND attempts=4 AND lease_until>? AND json_extract(snapshot,'$.reviewRecheck.startedAt') IS NULL`)
  .run(new Date().toISOString(),new Date().toISOString(),job.id,new Date().toISOString());
 if(!saved.changes)throw Error('native_review_invalid');
 return true;
}
