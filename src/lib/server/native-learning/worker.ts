import { observeOperation } from '../telemetry.ts';
import {createHash} from 'node:crypto';
import {engineDown} from '../lesson/engine-health.ts';
import {nativeWorkspace,type NativeWorkspace} from '../learning-archive.ts';
import {learningService} from '../learning-google.ts';
import {centralDriveApi,centralFileUrl,verifyCentralAccess,type CentralAccess} from '../central-drive/api.ts';
import {getStudentById,enrollmentsForStudent} from '../entities.ts';
import {type AuthoredLesson} from './authoring.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import {nativeAuthoringContext} from './preparation-brief.ts';
import {nativeReviewSubmission} from './preparation-review.ts';
import {nativeLessonBookingCurrent,nativeLessonEffectiveTeacher,claimNativeLessonJob,renewNativeLessonLease,cacheNativePublication,getNativeLessonJob,finishNativeLessonJob,failNativeLessonJob,reconcileNativeLessonJobs,type NativeLessonJob} from './jobs.ts';
import {nativeStudentFolder,placeHomeworkDoc} from './homework-placement.ts';
import {markNativeLessonWorkerCycle} from '../runtime-health.ts';
import {nativeDraftRecords,appendNativeDraftRecords,validateNativeDraftFiles,writeNativeGamesFile} from './register.ts';

interface Receipt {version:1;state:'draft';sourceHash:string;reviewFolderId:string;slides:{id:string;url:string;mimeType:string};notesLocation?:'slides';tutorNotes?:{id:string;url:string;mimeType:string};homework:{id:string;url:string;mimeType:string};activities:{id:string;title:string;url:string}[];provenance?:{kind:string;bundleVersion:string;sourceIds:string[];context:Record<string,unknown>;generation?:Omit<AuthoredLesson,'bundle'>}}
interface Options {
 enabled:()=>boolean;workspace:()=>NativeWorkspace|null;access:()=>CentralAccess;
 /** Checks the Google grant before generation; it throws `authorization` when the grant is dead. */
 verifyAccess?:(access:CentralAccess)=>Promise<void>;
 generate:(job:NativeLessonJob,signal:AbortSignal)=>Promise<AuthoredLesson>;
 publish:(input:{bundle:VisualLesson;key:string;activityBaseUrl:string},dependencies:{access:CentralAccess;workspace:NativeWorkspace})=>Promise<Receipt>;
 register:(access:CentralAccess,workspace:NativeWorkspace,job:NativeLessonJob,receipt:Receipt,bundle?:VisualLesson)=>Promise<void>;
 activityBaseUrl:()=>string;
 resumePractice?:()=>Promise<unknown>;
}
export const NATIVE_PREPARATION_REASONS:Record<string,string>={
 missing_brief:'חסרים מטרת השיעור או הידע הקודם של התלמיד/ה.',
 authoring_disabled:'היצירה האוטומטית כבויה כרגע.',
 workspace_unavailable:'מרחב ההוראה עדיין אינו זמין.',
 /* Legacy code still stored in native_lesson_jobs rows from older releases. */
 unsupported_context:'השיעור הזה לא נתמך עדיין ביצירה אוטומטית (מקצוע, כיתה או משך).',
};
/** Next step per reason; unknown or missing reasons fall back to manual preparation. */
export const NATIVE_PREPARATION_NEXT_STEPS:Record<string,string>={
 missing_brief:'השלימו את הפרטים בכרטיס השיעור והכנה תתחיל מחדש.',
 authoring_disabled:'הכינו את השיעור ידנית, או נסו שוב כשהיצירה תופעל.',
 workspace_unavailable:'הכינו את השיעור ידנית, או נסו שוב מאוחר יותר.',
 unsupported_context:'הכינו את השיעור ידנית.',
};
const PREPARATION_FALLBACK={reason:'ההכנה האוטומטית לא יכלה להתחיל בשיעור הזה.',nextStep:'הכינו את השיעור ידנית.'};
const PREPARATION_STATE_TEXT:Record<string,{reason:string;nextStep:string}>={
 queued:{reason:'השיעור ממתין בתור להכנה אוטומטית.',nextStep:'אין צורך לעשות דבר.'},
 preparing:{reason:'הטיוטה בהכנה עכשיו.',nextStep:'אין צורך לעשות דבר.'},
 review:{reason:'הטיוטה מוכנה ועדיין לא נשלחה לתלמיד/ה.',nextStep:'בדקו ואשרו אותה.'},
 failed:{reason:'ההכנה האוטומטית נכשלה.',nextStep:'בדקו את חיבור Google וחומרי המקור, או הכינו ידנית.'},
 cancelled:{reason:'השיעור בוטל.',nextStep:'אין צורך להכין.'},
};
/** Human-readable reason and next step for any job state, including stale or unknown reasons. */
export function describeNativePreparation(state:string,reason:string|null|undefined):{reason:string;nextStep:string}{
 if(state==='needs-preparation'){
  const known=reason?NATIVE_PREPARATION_REASONS[reason]:undefined;
  return known?{reason:known,nextStep:NATIVE_PREPARATION_NEXT_STEPS[reason!]??PREPARATION_FALLBACK.nextStep}:PREPARATION_FALLBACK;
 }
 return PREPARATION_STATE_TEXT[state]??PREPARATION_FALLBACK;
}
export const NATIVE_LESSON_LEASE_MS=10*60_000;
const LEASE_HEARTBEAT_MS=60_000;
/** Generation, repair and reviews can take 70 minutes. Allow another 30 for publication. */
const MAX_RUN_MS=100*60_000;
// Leave time to record the timeout under the existing lease after cancelling I/O.
const TIMEOUT_SETTLEMENT_MS=60_000;
/** A single serial drain per process. SQLite leases fence competing/restarted workers. */
export function nativeLessonWorker(options:Options){
 let active:Promise<void>|null=null;
 let practice:Promise<unknown>|null=null;
 async function run(job:NativeLessonJob){
  const finish=(reason:string)=>finishNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,state:'needs-preparation',reason});
  const effectiveTeacher=nativeLessonEffectiveTeacher(job);
  const pending=(job.bundle as {pendingPublication?:{receipt:Receipt;sourceVersion:string;archiveId:string}}|null)?.pendingPublication;
  let reviewed:{candidate:AuthoredLesson;contextHash:string}|undefined;
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let timeout:ReturnType<typeof setTimeout>|undefined;
  const deadline=Date.now()+MAX_RUN_MS;
  const controller=new AbortController();
  let rejectStopped!:(error:Error)=>void;
  const stopped=new Promise<never>((_,reject)=>{rejectStopped=reject;});
  // A fence check can stop the run before its first asynchronous phase.
  void stopped.catch(()=>{});
  const stop=(code='paused')=>{
   if(controller.signal.aborted)return;
   const error=Error(code);
   controller.abort(error);
   rejectStopped(error);
  };
  const bounded=<T>(work:Promise<T>)=>Promise.race([work,stopped]);
  const check=()=>{
   if(Date.now()>=deadline)stop('native_lease_timeout');
   controller.signal.throwIfAborted();
   const current=getNativeLessonJob(job.bookingId);
   if(!nativeLessonBookingCurrent(job)||!current||!nativeLessonBookingCurrent(current)||nativeLessonEffectiveTeacher(current)!==effectiveTeacher||Object.hasOwn(current.snapshot,'reviewRecheck')||current.state!=='preparing'||current.attempts!==job.attempts||!current.leaseUntil||Date.parse(current.leaseUntil)<=Date.now()||reviewed&&nativeReviewSubmission(current.snapshot,reviewed.candidate).contextHash!==reviewed.contextHash)throw Error('paused');
  };
  try{
   check();
   if(!nativeAuthoringContext(job.snapshot.brief)){finish('missing_brief');return;}
   if(!options.enabled()){finish('authoring_disabled');return;}
   const workspace=options.workspace();if(!workspace){finish('workspace_unavailable');return;}
   timeout=setTimeout(()=>stop('native_lease_timeout'),Math.max(0,deadline-Date.now()));
   timeout.unref();
   heartbeat=setInterval(()=>{
    try{
     check();
     const until=new Date(Math.min(Date.now()+NATIVE_LESSON_LEASE_MS,deadline+TIMEOUT_SETTLEMENT_MS)).toISOString();
     // An unchanged expiry can mean the lease is already capped. Recheck ownership before continuing.
     if(!renewNativeLessonLease(job,until))check();
    }catch(error){
     if(controller.signal.aborted||error instanceof Error&&error.message==='paused'){clearInterval(heartbeat);stop();}
     // A later tick can recover a transient database failure while the lease is live.
    }
   },LEASE_HEARTBEAT_MS);
   heartbeat.unref();
   const rawAccess=options.access(),access={...rawAccess,signal:controller.signal,assertCurrent(){check();rawAccess.assertCurrent();check();if(!options.enabled()||options.workspace()?.archiveId!==workspace.archiveId)throw Error('paused');}};
   access.assertCurrent();
   if(options.verifyAccess){await bounded(options.verifyAccess(access));access.assertCurrent();}
   const source=await bounded(observeOperation('lesson.prepare', () => options.generate(job,controller.signal)));
   const reviewedJob=getNativeLessonJob(job.bookingId);if(!reviewedJob)throw Error('paused');
   const contextHash=nativeReviewSubmission(reviewedJob.snapshot,source).contextHash;
   // Sealed historical receipts retain their original binding; only subsequent changes are fenced.
   if(source.validation&&!pending&&(reviewedJob.snapshot as any).validationBinding?.contextHash!==contextHash)throw Error('paused');
   reviewed={candidate:source,contextHash};
   access.assertCurrent();
   const key=`booking-${job.bookingId}-student-${job.studentId}-${createHash('sha256').update(source.version).digest('hex').slice(0,20)}`;
   if(pending&&(pending.sourceVersion!==source.version||pending.archiveId!==workspace.archiveId))throw Error('conflict');
   const published=pending?.receipt??await bounded(observeOperation('lesson.publish', () => options.publish({bundle:source.bundle,key,activityBaseUrl:`${options.activityBaseUrl()}/${job.bookingId}`},{access,workspace})));
   const authored=source as AuthoredLesson,brief=job.snapshot.brief!;
   const receipt={...published,provenance:{kind:'fresh-booking-generation',bundleVersion:source.version,sourceIds:(authored.sources??[]).map(x=>x.id),context:{subject:brief.subject,level:brief.level,durationMin:brief.durationMin,readiness:brief.readiness},generation:{version:source.version,model:authored.model,rulesHash:authored.rulesHash,contextHash:authored.contextHash,cliVersion:authored.cliVersion,authoringFingerprint:authored.authoringFingerprint,sources:authored.sources,feedbackPolicyHash:authored.feedbackPolicyHash,runFolderHash:authored.runFolderHash,feedbackPolicyIds:authored.feedbackPolicyIds,validation:authored.validation}}};
   access.assertCurrent();
   if(!pending&&!cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{receipt,sourceVersion:source.version,archiveId:workspace.archiveId}}))throw Error('paused');
   await bounded(observeOperation('lesson.register', () => options.register(access,workspace,job,receipt,source.bundle)));
   access.assertCurrent();
   finishNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,state:'review',bundle:{...receipt,studentDelivery:'blocked-owner-review-required'}});
  }catch(e){
   const code=controller.signal.aborted?String(controller.signal.reason?.message):e instanceof Error?(typeof (e as Error&{kind?:unknown}).kind==='string'?String((e as Error&{kind:string}).kind):e.message):'';
   if(code==='native_brief_required'){finish('missing_brief');return;}
   const safe=['native_lease_timeout','authorization','permissions','ownership','privacy','conflict','api_setup','quota','disconnected','disabled','paused','source_limit','native_register_schema','engine-quota','engine-auth','engine-missing','engine-home-guidance','engine-timeout','bad-output','native_authoring_invalid','engine-failed','native_review_revise','native_review_blocked','native_review_invalid','native_review_repair_limit','native_review_failed','native_review_evidence','native_review_input','native_authoring_locked','native_feedback_policy_limit'].includes(code)||/^native_player_[a-z_]+$/.test(code)||code==='native_text_overflow'?code:'native_preparation_failed';
   const quota=safe==='engine-quota'?{reset:engineDown()?.until??null,lessonStart:job.snapshot.start}:undefined;
   failNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,code:safe,quota,retryable:['quota','native_preparation_failed','paused'].includes(safe)});
  }finally{
   clearInterval(heartbeat);
   clearTimeout(timeout);
  }
 }
 function queue(){
  if(!practice&&options.resumePractice)practice=Promise.resolve().then(options.resumePractice)
   .catch(()=>console.warn('Native practice recovery failed')).finally(()=>{practice=null;});
  if(active)return;
  active=(async()=>{reconcileNativeLessonJobs();for(let count=0;count<100;count++){const job=claimNativeLessonJob({leaseMs:NATIVE_LESSON_LEASE_MS});if(!job)break;await run(job);}})().catch(()=>{/* Durable queue survives a transient local failure. */}).finally(()=>{active=null;});
 }
 return{queue,async settled(){while(active||practice)await Promise.all([active,practice]);}};
}
let worker:ReturnType<typeof nativeLessonWorker>|undefined;
export function nativeLearningWorker(){return worker??=nativeLessonWorker({
 enabled:()=>process.env.NATIVE_LESSON_AUTHORING_ENABLED==='true',workspace:nativeWorkspace,access:()=>learningService().syncAccess(),
 verifyAccess:access=>verifyCentralAccess(access),
 async generate(job,signal){
  const {prepareReviewedNativeLesson}=await import('./preparation-review.ts');
  return prepareReviewedNativeLesson(job,{signal});
 },
 activityBaseUrl:()=>new URL('/app/native-review-activities',process.env.SITE_URL).href,
 async resumePractice(){
  const {deliverLesson,lessonDelivery,studentDeliveryEnabled}=await import('./delivery.ts');
  if(!studentDeliveryEnabled())return;
  const {resumeStalePracticePreparations}=await import('./coverage-practice.ts');
  await resumeStalePracticePreparations(async(bookingId,releaseId,practiceRecovery)=>{
   const delivery=lessonDelivery(bookingId);
   if(delivery?.releaseId===releaseId&&['pending','failed'].includes(delivery.status))await deliverLesson(bookingId,{practiceRecovery});
  });
 },
 async publish(input,dependencies){const{publishNativeReviewBundle}=await import('./bundle.ts');return publishNativeReviewBundle(input,dependencies);},
 async register(access,workspace,job,receipt,bundle){
  const student=getStudentById(job.studentId);if(!student)throw Error('ownership');
  const api=centralDriveApi({access,checkpoint:{read:()=>null,write:()=>{}}});
  await api.prepare();
  const folder=await nativeStudentFolder(api,access.config.learningFolderId,workspace,student);
  await validateNativeDraftFiles(api,workspace,receipt,access.config,folder.id);
  await placeHomeworkDoc(api,receipt.homework.id,receipt.reviewFolderId,folder.id);
  const index=await api.json(`https://www.googleapis.com/drive/v3/files/${workspace.indexId}?fields=id,mimeType,owners(emailAddress),permissions(type),trashed,appProperties`);
  if(index.id!==workspace.indexId||index.mimeType!=='application/vnd.google-apps.spreadsheet'||index.trashed||index.appProperties?.meaCentralScope!==api.scope||!index.owners?.some((o:{emailAddress?:string})=>o.emailAddress?.toLowerCase()===access.config.ownerEmail.toLowerCase()))throw Error('ownership');
  if(!Array.isArray(index.permissions)||index.permissions.some((p:{type?:string})=>!['user','group'].includes(p.type??'')))throw Error('privacy');
  const profile=await api.profile({id:student.id,code:student.code,name:student.name,goals:student.goals,style:student.style,notes:student.notes,progress:student.progress,progress_note:student.progress_note,subjects:enrollmentsForStudent(student.id).map(e=>e.subject).join(', ')},folder.id,workspace.indexId);
  const gamesFile=bundle?await writeNativeGamesFile(api,{gamesId:workspace.gamesId,reviewFolderId:receipt.reviewFolderId},bundle,job.bookingId):null;
  await appendNativeDraftRecords(api,workspace.indexId,nativeDraftRecords(job,receipt,student.name,{profileUrl:centralFileUrl(profile.file),folderUrl:centralFileUrl(folder)},gamesFile));
 },
});}
export function queueNativeLessonWork(){nativeLearningWorker().queue();}
let timer:ReturnType<typeof setInterval>|undefined;
export function startNativeLessonWorker(){if(timer)return;markNativeLessonWorkerCycle();queueNativeLessonWork();timer=setInterval(()=>{markNativeLessonWorkerCycle();queueNativeLessonWork();},30_000);timer.unref();}
