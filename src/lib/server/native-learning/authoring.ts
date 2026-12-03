import {assertNativeReviewRecheck} from './review-recheck.ts';
import {tutorAlignment} from './review-alignment.ts';
import {officialQuestion} from '../lesson/official-questions.ts';
import {nativeAuthoringContext} from './preparation-brief.ts';
import{createHash}from'node:crypto';
import{execFileSync}from'node:child_process';
import{engineBin}from'../lesson/engine.ts';
import manifest from './authoring-manifest.json' with{type:'json'};
import{handle}from'../db.ts';
import{generateVisualLesson,type VisualOutputDiagnostic}from'../lesson/visual-generation.ts';
import{visualAuthoringRules}from'../../learning/deck/rules.ts';
import{visualLessonProblems,type VisualLesson}from'../../learning/deck/model.ts';
import{acceptedFeedbackRules}from'../learning-feedback/store.ts';
import{getNativeLessonJob,type NativeLessonJob}from'./jobs.ts';
import type{NativeValidation}from'./validation.ts';
export interface AuthoredLesson{bundle:VisualLesson;version:string;kind?:string;model?:string;rulesHash?:string;contextHash?:string;cliVersion?:string;authoringFingerprint?:string;sources?:Array<{id:string;sha256:string}>;feedbackPolicyHash?:string;validation?:NativeValidation}
export interface NativeRepairFeedback{parentVersion:string;findings:NativeValidation['findings']}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');

function slideRepairIds(parent:VisualLesson,feedback:NativeRepairFeedback):string[]{
 const slideIds=new Set(parent.slides.map(slide=>slide.id));
 const otherArtifacts=[...parent.objectives,...parent.tasks,...parent.homework,
  ...parent.games.flatMap(game=>[game,...game.rounds])];
 const otherIds=new Set(['lesson','evidence',...otherArtifacts.map(item=>item.id)]);
 const targets=[...new Set(feedback.findings.map(finding=>finding.target))];
 return targets.every(id=>slideIds.has(id)&&!otherIds.has(id))?targets:[];
}

function applySlideRepair(parent:VisualLesson,proposal:VisualLesson,targets:string[]):VisualLesson{
 const replacements=new Map<string,VisualLesson['slides'][number]>();
 for(const slide of proposal.slides){
  if(!targets.includes(slide.id))continue;
  if(replacements.has(slide.id))throw Error('native_authoring_invalid');
  replacements.set(slide.id,slide);
 }
 if(replacements.size!==targets.length)throw Error('native_authoring_invalid');
 return {...parent,slides:parent.slides.map(slide=>replacements.get(slide.id)??slide)};
}

/** A stale caller may never replace the current authored candidate or its review state. */
export function currentAuthoringJob(job:NativeLessonJob):NativeLessonJob{
 const now=new Date().toISOString();
 if(!handle().prepare(`SELECT 1 FROM native_lesson_jobs j JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id WHERE j.id=? AND j.booking_id=? AND j.student_id=? AND j.attempts=? AND j.state='preparing' AND j.lease_until>? AND b.status='confirmed'`).get(job.id,job.bookingId,job.studentId,job.attempts,now))throw Error('paused');
 return getNativeLessonJob(job.bookingId)!;
}
function nativeEngineInfo(){
 let cliVersion:string;try{cliVersion=execFileSync(engineBin(),['--version'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim().slice(0,120);}catch{throw Error('engine-missing');}
 return{model:process.env.NATIVE_LESSON_MODEL??'gpt-5.6-terra',cliVersion};
}
export async function authorNativeLesson(job:NativeLessonJob,generate:typeof generateVisualLesson=generateVisualLesson,engineInfo=nativeEngineInfo,reviewFeedback?:NativeRepairFeedback):Promise<AuthoredLesson>{
 const current=currentAuthoringJob(job),snapshot=current.snapshot as typeof current.snapshot&{authored?:AuthoredLesson;authoringPolicy?:{guidance:string[];hash:string};reviewRepair?:{count:number};validation?:NativeValidation};
 if(assertNativeReviewRecheck(current)){if(reviewFeedback)throw Error('native_review_repair_limit');return snapshot.authored!;}
 const brief=snapshot.brief;
 const teaching=nativeAuthoringContext(brief);
 if(!teaching||!brief)throw Error('native_brief_required');
 const cached=snapshot.authored;
 if(cached&&!reviewFeedback)return cached;
 if(!cached){
  const alignment=tutorAlignment(brief);
  if(alignment.goal.status!=='verified'||alignment.priorKnowledge.status!=='verified')throw Error('native_review_blocked');
 }
 if(current.bundle)throw Error('native_authoring_locked');
 if(reviewFeedback&&(!cached||reviewFeedback.parentVersion!==cached.version||snapshot.validation?.status!=='revise'||snapshot.validation.contentHash!==cached.version||JSON.stringify(snapshot.validation.findings)!==JSON.stringify(reviewFeedback.findings)))throw Error('native_review_invalid');
 if(reviewFeedback&&(snapshot.reviewRepair?.count??0)>=1)throw Error('native_review_repair_limit');
 const policy=reviewFeedback?(snapshot.authoringPolicy??{guidance:[],hash:cached?.feedbackPolicyHash??hash('[]')}):acceptedFeedbackRules();
 if(policy.guidance.length>100||JSON.stringify(policy.guidance).length>32000)throw Error('native_feedback_policy_limit');
 const info=engineInfo(),model=reviewFeedback?cached!.model:info.model,cliVersion=info.cliVersion;
 if(!model)throw Error('native_review_invalid');
 if(reviewFeedback){
  // Reserve the single automatic repair before spending a model call. Crash/restart cannot repeat it.
  const now=new Date().toISOString(),lineage={count:1,parentVersion:cached!.version,startedAt:now,findings:reviewFeedback.findings};
  const r=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authoredParent',json(?),'$.reviewRepair',json(?),'$.reviewParentValidation',json(?),'$.reviewParentValidationBinding',json(?)),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL AND json_extract(snapshot,'$.authored.version')=? AND COALESCE(json_extract(snapshot,'$.reviewRepair.count'),0)=0 AND json_extract(snapshot,'$.validation.status')='revise' AND json_extract(snapshot,'$.validation.contentHash')=? AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(cached),JSON.stringify(lineage),JSON.stringify(snapshot.validation),JSON.stringify((snapshot as any).validationBinding??null),now,job.id,job.attempts,now,cached!.version,cached!.version);
  if(!r.changes)throw Error('paused');
 }
 const repairSlides=reviewFeedback?slideRepairIds(cached!.bundle,reviewFeedback):[];
 let request=teaching.request;
 if(reviewFeedback)request+='\nתקנו את ממצאי הבדיקה העצמאית שבהיסטוריה. שמרו על מטרת השיעור והרמה. הפיקו חבילה מלאה ומתוקנת.';
 if(repairSlides.length)request+=' שנו רק את השקפים המסומנים לתיקון בהיסטוריה. שמרו על מזהי השקפים, סדרם וכל תוכן אחר בחבילה.';
 const context={
  purpose:'booking' as const,subject:brief.subject??'',level:brief.level??'',durationMin:brief.durationMin!,
  request,
  preparationEvidence:{
   bookingRequest:brief.bookingRequest??null,planGoal:brief.planGoal??null,profileGoals:brief.profileGoals??null,
   excludedCurriculumRefs:brief.excludedCurriculumRefs??[],curriculum:brief.curriculum??[],prerequisiteDiagnostics:brief.prerequisiteDiagnostics??[],officialSourceIds:brief.officialSourceIds??[],
   recommendations:brief.recommendations??[],prerequisiteBlockers:brief.prerequisiteBlockers??[],
   reports:brief.reports??[],homework:brief.homework??[],questionnaire:brief.questionnaire??null,
   familyReported:brief.familyReported?{
    source:brief.familyReported.source,grade:brief.familyReported.grade,bagrutUnits:brief.familyReported.bagrutUnits,
    schoolTopics:brief.familyReported.schoolTopics,difficulties:brief.familyReported.difficulties,goals:brief.familyReported.goals,
    upcomingExamDate:brief.familyReported.upcomingExamDate,upcomingExamNote:brief.familyReported.upcomingExamNote
   }:null
  },
  history:[
   ...(brief.observations??[]),
   ...(brief.practice??[]).map(p=>({kind:'practice',...p,mastery:'not-inferred'})),
   ...(brief.previousAssignedSourceIds??[]).map(sourceId=>({kind:'previous-assignment-source',sourceId,use:'not-confirmed'})),
   ...(policy.guidance.length?[{kind:'human-approved-generation-guidance',hash:policy.hash,guidance:policy.guidance}]:[]),
   ...(reviewFeedback?[{kind:'independent-review-required-corrections',parentVersion:cached!.version,
    parent:cached!.bundle,findings:reviewFeedback.findings,
    ...(repairSlides.length?{replaceOnlySlideIds:repairSlides}:{})}]:[])
  ],
  preparation:{mode:teaching.mode,requestSource:teaching.requestSource,readiness:brief.readiness},
  readiness:teaching.readiness
 };
 const rejections:Array<{attempt:number;diagnostic:VisualOutputDiagnostic}>=[];
 const proposal=await generate({context,sourceIds:brief.officialSourceIds??[],model,onRejected:({attempt,diagnostic})=>{
  rejections.push({attempt,diagnostic});
  const now=new Date().toISOString();
  const diagnostics={jobAttempt:job.attempts,phase:reviewFeedback?'review-repair':'initial',rejections};
  const saved=handle().prepare(`UPDATE native_lesson_jobs
   SET snapshot=json_set(snapshot,'$.authoringDiagnostics',json(?)),updated_at=?
   WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL
   AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`)
   .run(JSON.stringify(diagnostics),now,job.id,job.attempts,now);
  if(!saved.changes)throw Error('paused');
 }});
 // Keep the full response schema, but only take replacements at trusted parent slide IDs.
 const bundle=repairSlides.length?applySlideRepair(cached!.bundle,proposal,repairSlides):proposal;
 const sourceAnswers=Object.fromEntries((brief.officialSourceIds??[]).map(id=>[id,officialQuestion(id)!.answers!]));
 if(visualLessonProblems(bundle,{durationMin:context.durationMin,sourceAnswers}).length)throw Error('native_authoring_invalid');
 const authored={bundle,version:hash(JSON.stringify(bundle)),kind:'fresh-booking-generation',model,cliVersion,authoringFingerprint:manifest.fingerprint,sources:(brief.officialSourceIds??[]).map(id=>({id,sha256:officialQuestion(id)!.documentSha256})),rulesHash:hash(JSON.stringify({base:visualAuthoringRules(context),acceptedFeedback:policy})),contextHash:hash(JSON.stringify(context)),feedbackPolicyHash:policy.hash};
 if(reviewFeedback&&authored.version===cached!.version)throw Error('native_review_revise');
 const now=new Date().toISOString();
 const sql=reviewFeedback?`AND json_extract(snapshot,'$.authored.version')=? AND json_extract(snapshot,'$.reviewRepair.parentVersion')=? AND json_extract(snapshot,'$.reviewRepair.count')=1`:`AND json_extract(snapshot,'$.authored') IS NULL`;
 const result=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?),'$.authoringPolicy',json(?)),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL ${sql} AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(authored),JSON.stringify(policy),now,job.id,job.attempts,now,...(reviewFeedback?[cached!.version,cached!.version]:[]));
 if(!result.changes)throw Error('paused');
 return authored;
}
