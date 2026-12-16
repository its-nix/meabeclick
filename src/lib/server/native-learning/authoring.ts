import{compileStudentMemory,type CompiledMemory}from'../student-memory/index.ts';
import{factualPinnedMemory}from'../student-memory/store.ts';
import{createHash}from'node:crypto';
import{execFileSync}from'node:child_process';
import{nativeAuthoringContext}from'./preparation-brief.ts';
import{tutorAlignment}from'./review-alignment.ts';
import{officialQuestion}from'../lesson/official-questions.ts';
import{engineBin}from'../lesson/engine.ts';
import{engineDown}from'../lesson/engine-health.ts';
import manifest from './authoring-manifest.json' with{type:'json'};
import{handle}from'../db.ts';
import{generateVisualLesson}from'../lesson/visual-generation.ts';
import type{NativeAuthoringDiagnostics}from'../../native-authoring-diagnostics.ts';
import{visualAuthoringRules}from'../../learning/deck/rules.ts';
import{visualLessonProblems,type VisualLesson}from'../../learning/deck/model.ts';
import{feedbackPolicyHash,feedbackRules,selectRunRules,type FeedbackRule,type RunRuleContext}from'../learning-feedback/rules.ts';
import{bookingRuleContext}from'./rule-context.ts';
import type{CompiledRunFolder}from'./run-folder.ts';
import{hasRevokedFeedbackGuidance}from'../learning-feedback/store.ts';
import{getNativeLessonJob,type NativeLessonJob}from'./jobs.ts';
import{compileTeachingGuidance}from'./run-folder.ts';
import type{NativeValidation}from'./validation.ts';
export interface AuthoredLesson{bundle:VisualLesson;version:string;kind?:string;model?:string;rulesHash?:string;contextHash?:string;memoryHash?:string;cliVersion?:string;authoringFingerprint?:string;sources?:Array<{id:string;sha256:string}>;feedbackPolicyHash?:string;runFolderHash?:string;feedbackPolicyIds?:number[];validation?:NativeValidation}
interface PinnedScopedPolicy{hash:string;context:RunRuleContext;rules:FeedbackRule[]}
export type PinnedAuthoringPolicy=PinnedScopedPolicy|{hash:string;guidance:string[]};
interface PolicySnapshot{authoringPolicy?:PinnedAuthoringPolicy;reviewerPolicy?:PinnedScopedPolicy}
export interface NativeRepairFeedback{parentVersion:string;findings:NativeValidation['findings']}
/** Lineage of the single automatic repair. `count` marks the reservation; the repair is spent once its candidate
 * replaced `parentVersion` as `authored`. A reservation whose attempt died first is re-run by a later attempt, up to MAX_REPAIR_STARTS. */
interface ReviewRepair{count:number;parentVersion:string;startedAt?:string;findings?:NativeValidation['findings'];attempt?:number;starts?:number;unchanged?:boolean}
/** Crash or lease-expiry restarts of an unfinished repair. Tutor retries reset retry_failures and lease_expiries (not `attempts`,
 * which only increments at claim, jobs.ts), so this cap bounds model spend on its own. */
export const MAX_REPAIR_STARTS=3;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');

type RepairKind='slides'|'tasks'|'homework'|'games'|'rounds';
/** Items one repair may replace. `required` were named as finding targets; the rest only may change with them. */
interface RepairScope{ids:Map<string,RepairKind>;required:string[];slidesOnly:boolean}
/** Reviewers list several items in one target: "g1r7, g1r9", "s2; s4", "t1 / h1", "s6–s12".
 * Null means a target is not an item of this lesson, so the repair needs the complete candidate. */
function repairScope(parent:VisualLesson,feedback:NativeRepairFeedback):RepairScope|null{
 const kinds=new Map<string,RepairKind|null>(['lesson','evidence',...parent.objectives.map(item=>item.id)].map(id=>[id,null]));
 const add=(kind:RepairKind,items:{id:string}[])=>{for(const {id} of items)kinds.set(id,kinds.has(id)?null:kind);};
 add('slides',parent.slides);add('tasks',parent.tasks);add('homework',parent.homework);add('games',parent.games);
 add('rounds',parent.games.flatMap(game=>game.rounds));
 const slideIds=parent.slides.map(slide=>slide.id),required=new Set<string>();
 for(const {target} of feedback.findings){
  const names=target.split(/[\s,;/]+/u).filter(Boolean);
  if(!names.length)return null;
  for(const name of names){
   const range=name.split('–'),from=slideIds.indexOf(range[0]),to=slideIds.indexOf(range[1]);
   const items=range.length===2&&from>=0&&to>=from?slideIds.slice(from,to+1):[name];
   for(const id of items){if(!kinds.get(id))return null;required.add(id);}
  }
 }
 if(!required.size)return null;
 const ids=new Map([...required].map(id=>[id,kinds.get(id)!]));
 // A correction can name a second place to update, and a slide may restate the task it shows.
 for(const {requestedChange} of feedback.findings)for(const id of requestedChange.match(/[A-Za-z][A-Za-z0-9-]*/gu)??[]){
  const kind=kinds.get(id);if(kind)ids.set(id,kind);
 }
 for(const slide of parent.slides)if(slide.taskId&&ids.get(slide.taskId)==='tasks'&&kinds.get(slide.id))ids.set(slide.id,'slides');
 return{ids,required:[...required],slidesOnly:[...ids.values()].every(kind=>kind==='slides')};
}

function applyRepair(parent:VisualLesson,proposal:VisualLesson,{ids,required}:RepairScope):VisualLesson{
 const replaced=new Set<string>();
 const merge=<T extends{id:string}>(kind:RepairKind,before:T[],after:T[]):T[]=>before.map(item=>{
  if(ids.get(item.id)!==kind)return item;
  const found=after.filter(other=>other.id===item.id);
  if(found.length>1)throw Error('native_authoring_invalid');
  if(!found.length)return item;
  replaced.add(item.id);return found[0];
 });
 const games=merge('games',parent.games,proposal.games).map(game=>{
  // A game replaced as a whole already carries its new rounds.
  if(replaced.has(game.id)){for(const round of game.rounds)replaced.add(round.id);return game;}
  return{...game,rounds:merge('rounds',game.rounds,proposal.games.find(other=>other.id===game.id)?.rounds??[])};
 });
 const bundle={...parent,slides:merge('slides',parent.slides,proposal.slides),tasks:merge('tasks',parent.tasks,proposal.tasks),
  homework:merge('homework',parent.homework,proposal.homework),games};
 if(required.some(id=>!replaced.has(id)))throw Error('native_authoring_invalid');
 return bundle;
}

/** A stale caller may never replace the current authored candidate or its review state. */
export function currentAuthoringJob(job:NativeLessonJob):NativeLessonJob{
 const now=new Date().toISOString();
 if(!handle().prepare(`SELECT 1 FROM native_lesson_jobs j JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id WHERE j.id=? AND j.booking_id=? AND j.student_id=? AND j.attempts=? AND j.state='preparing' AND json_type(j.snapshot,'$.reviewRecheck') IS NULL AND j.lease_until>? AND b.status='confirmed'`).get(job.id,job.bookingId,job.studentId,job.attempts,now))throw Error('paused');
 return getNativeLessonJob(job.bookingId)!;
}
function nativeEngineInfo(){
 let cliVersion:string;try{cliVersion=execFileSync(engineBin(),['--version'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim().slice(0,120);}catch{throw Error('engine-missing');}
 return{model:process.env.NATIVE_LESSON_MODEL??'gpt-5.6-terra',cliVersion};
}
export function authoringPolicyNeedsRefresh(job:NativeLessonJob):boolean {
 // The current manifest is provenance for a new candidate. Only revoked guidance invalidates a saved candidate's policy.
 const {authoringPolicy}=job.snapshot as typeof job.snapshot&PolicySnapshot;
 if(job.bundle||!authoringPolicy)return false;
 if('guidance' in authoringPolicy)return hasRevokedFeedbackGuidance(authoringPolicy.guidance);
 const rules=pinnedRunRules(authoringPolicy,authoringPolicy.context);
 return unrevokedPinnedRules(rules).length!==rules.length;
}

export function pinnedRunRules(policy:PinnedAuthoringPolicy|undefined,context:RunRuleContext):FeedbackRule[]{
 if(!policy)return [];
 if('rules' in policy)return selectRunRules(context,policy.rules);
 if(context.role!=='generator')return [];
 // Older candidates stored only text. Synthetic IDs preserve order and stay out of receipts.
 const legacy=[...policy.guidance].sort().map((guidance,index):FeedbackRule=>({
  id:index-policy.guidance.length,runId:0,guidance,level:4,scopeKey:context.subject,target:'generator',artifactType:'any',revokedAt:null,
 }));
 return selectRunRules(context,legacy);
}

function unrevokedPinnedRules(rules:FeedbackRule[]):FeedbackRule[]{
 if(!rules.length)return rules;
 const revoked=new Set(handle().prepare(`SELECT id FROM learning_feedback_policies
  WHERE revoked_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`)
  .all(JSON.stringify(rules.map(rule=>rule.id))).map(row=>Number(row.id)));
 return rules.filter(rule=>!revoked.has(rule.id));
}

export function reviewerPolicyForAttempt(job:NativeLessonJob){
 const {reviewerPolicy}=job.snapshot as typeof job.snapshot&PolicySnapshot;
 const context=reviewerPolicy?.context??bookingRuleContext(job.snapshot.brief,'reviewer');
 const rules=pinnedRunRules(reviewerPolicy,context);
 return {context,rules:job.bundle?rules:unrevokedPinnedRules(rules)};
}

function pinBookingPolicy(context:RunRuleContext,active:FeedbackRule[]):PinnedScopedPolicy{
 const rules=selectRunRules(context,active);
 return {context,rules,hash:feedbackPolicyHash(rules)};
}

/** Instructional inputs only: refresh/write timestamps and private material links are bookkeeping. */
export function preparationEvidence(brief:NonNullable<NativeLessonJob['snapshot']['brief']>){
 return {
  bookingRequest:brief.bookingRequest?(({text,from,scope,source})=>({text,from,scope,source}))(brief.bookingRequest):null,
  planGoal:brief.planGoal??null,planTemplateId:brief.planTemplateId??null,targetSkillKeys:brief.targetSkillKeys??[],
  profileGoals:brief.profileGoals??null,excludedCurriculumRefs:brief.excludedCurriculumRefs??[],
  curriculum:brief.curriculum??[],prerequisiteDiagnostics:brief.prerequisiteDiagnostics??[],officialSourceIds:brief.officialSourceIds??[],
  recommendations:brief.recommendations??[],prerequisiteBlockers:brief.prerequisiteBlockers??[],
  reports:brief.reports??[],homework:(brief.homework??[]).map(({at,...item})=>item),questionnaire:brief.questionnaire??null,
  familyReported:brief.familyReported?{
   source:brief.familyReported.source,grade:brief.familyReported.grade,bagrutUnits:brief.familyReported.bagrutUnits,
   schoolTopics:brief.familyReported.schoolTopics,difficulties:brief.familyReported.difficulties,goals:brief.familyReported.goals,
   upcomingExamDate:brief.familyReported.upcomingExamDate,upcomingExamNote:brief.familyReported.upcomingExamNote
  }:null
 };
}
/** Each family-report field and the intake memory item written from it. */
const FAMILY_FIELD_SOURCES={grade:'intake:grade',bagrutUnits:'intake:bagrut-units',goals:'intake:goals',schoolTopics:'intake:school-topics',
 difficulties:'intake:difficulties',upcomingExamDate:'intake:exam',upcomingExamNote:'intake:exam'} as const;
/**
 * The creator reads each fact once. When the pinned memory carries a plan
 * event or an intake field, its dated, tiered memory line replaces the brief's
 * copy of the same source. Only pins that list their sources dedupe, so older
 * candidates keep the exact context (and replay fingerprint) they were made with.
 */
function memorySources(memory?:CompiledMemory){
 if(!memory?.itemIds.length||!Array.isArray(memory.sources))return null;
 const refs=(kind:string)=>new Set(memory.sources!.filter(s=>s.kind===kind).map(s=>s.ref));
 return {planEvents:refs('plan'),intake:refs('intake')};
}
export function bookingGenerationContext(brief:NativeLessonJob['snapshot']['brief'],memory?:CompiledMemory){
 const teaching=nativeAuthoringContext(brief);
 if(!teaching||!brief)throw Error('native_brief_required');
 const carried=memorySources(memory),evidence=preparationEvidence(brief);
 if(carried&&evidence.familyReported){
  const family={...evidence.familyReported} as Record<string,unknown>;
  for(const [field,ref] of Object.entries(FAMILY_FIELD_SOURCES))if(carried.intake.has(ref))family[field]=null;
  evidence.familyReported=family as typeof evidence.familyReported;
 }
 return {
  purpose:'booking' as const,subject:brief.subject!,level:brief.level!,durationMin:brief.durationMin!,
  request:teaching.request,preparationEvidence:evidence,
  history:[
   ...(brief.observations??[]).filter(item=>!carried||item.eventId==null||!carried.planEvents.has(`plan-event:${item.eventId}`)).map(({at,eventId,...item})=>item),
   ...(memory?.itemIds.length?[{kind:'student-memory',text:memory.text,hash:memory.hash}]:[]),
   ...(brief.practice??[]).map(({at,...p})=>({kind:'practice',...p,mastery:'not-inferred'})),
   ...(brief.previousAssignedSourceIds??[]).map(sourceId=>({kind:'previous-assignment-source',sourceId,use:'not-confirmed'})),
  ] as unknown[],
  preparation:{mode:teaching.mode,requestSource:teaching.requestSource,readiness:brief.readiness},
  readiness:teaching.readiness
 };
}

export function memoryForPreparation(job:NativeLessonJob):CompiledMemory{
 // The reviewer sees the pinned memory, but does not receive the generator's observation list.
 return compileStudentMemory(job.studentId,'tutor');
}

export async function authorNativeLesson(job:NativeLessonJob,generate:typeof generateVisualLesson=generateVisualLesson,engineInfo=nativeEngineInfo,reviewFeedback?:NativeRepairFeedback,signal?:AbortSignal):Promise<AuthoredLesson>{
 signal?.throwIfAborted();
 const current=currentAuthoringJob(job),snapshot=current.snapshot as typeof current.snapshot&PolicySnapshot&{authored?:AuthoredLesson;reviewRepair?:ReviewRepair;validation?:NativeValidation;authoringDiagnostics?:NativeAuthoringDiagnostics};
 const brief=snapshot.brief;
 const cached=snapshot.authored;
 const refresh=Boolean(cached&&!reviewFeedback&&authoringPolicyNeedsRefresh(current));
 if(cached&&!reviewFeedback&&!refresh)return cached;
 if(current.bundle)throw Error('native_authoring_locked');
 const instructionalHash=hash(JSON.stringify(bookingGenerationContext(brief)));
 const alignment=tutorAlignment(brief);
 if(alignment.goal.status!=='verified'||alignment.priorKnowledge.status!=='verified')throw Error('native_review_blocked');
 const sources=(brief?.officialSourceIds??[]).map(id=>{
  const source=officialQuestion(id);if(!source?.answers)throw Error('native_authoring_invalid');return source;
 });
 if(reviewFeedback&&(!cached||reviewFeedback.parentVersion!==cached.version||snapshot.validation?.status!=='revise'||snapshot.validation.contentHash!==cached.version||JSON.stringify(snapshot.validation.findings)!==JSON.stringify(reviewFeedback.findings)))throw Error('native_review_invalid');
 const priorRepair=snapshot.reviewRepair,reserved=(priorRepair?.count??0)>=1;
 // Reserved for this exact candidate but never replaced it: an earlier attempt stopped mid-repair.
 const unfinished=reserved&&priorRepair!.parentVersion===cached?.version&&priorRepair!.unchanged!==true;
 if(reviewFeedback&&reserved&&(!unfinished||priorRepair!.attempt===job.attempts||(priorRepair!.starts??1)>=MAX_REPAIR_STARTS))throw Error('native_review_repair_limit');
 const repairStarts=unfinished?(priorRepair!.starts??1)+1:1;
 const pinnedMemory=snapshot.studentMemory??memoryForPreparation(current);
 const memory=factualPinnedMemory(pinnedMemory);
 const context=bookingGenerationContext(brief,memory);
 const scope=reviewFeedback?repairScope(cached!.bundle,reviewFeedback):null;
 const bookingContext=bookingRuleContext(brief,'generator');
 const active=reviewFeedback?[]:feedbackRules(true);
 const policy=reviewFeedback?(snapshot.authoringPolicy??{guidance:[],hash:cached?.feedbackPolicyHash??hash('[]')}):pinBookingPolicy(bookingContext,active);
 const reviewerPolicy=reviewFeedback?snapshot.reviewerPolicy:
  pinBookingPolicy({...bookingContext,role:'reviewer'},active);
 const policyContext='context' in policy?policy.context:bookingContext;
 const ruleContext:RunRuleContext={...policyContext,artifactTypes:scope?.slidesOnly?['slides']:policyContext.artifactTypes};
 const rules=pinnedRunRules(policy,ruleContext);
 compileTeachingGuidance(rules);
 if(reviewFeedback){
  const down=engineDown();
  if(down?.kind==='engine-quota'&&down.until&&Date.parse(down.until)>Date.now())throw Error('engine-quota');
 }
 const info=engineInfo(),model=reviewFeedback?cached!.model:info.model,cliVersion=info.cliVersion;
 if(!model)throw Error('native_review_invalid');
 if(reviewFeedback){
  // Reserve the single automatic repair before spending a model call. Only a later attempt may re-run an
  // unfinished reservation (the old attempt's writes are fenced), and only MAX_REPAIR_STARTS times in all.
  const now=new Date().toISOString(),lineage:ReviewRepair={count:1,parentVersion:cached!.version,startedAt:now,findings:reviewFeedback.findings,attempt:job.attempts,starts:repairStarts};
  const r=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authoredParent',json(?),'$.reviewRepair',json(?),'$.reviewParentValidation',json(?),'$.reviewParentValidationBinding',json(?)),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL AND json_extract(snapshot,'$.authored.version')=? AND (CASE WHEN COALESCE(json_extract(snapshot,'$.reviewRepair.count'),0)=0 THEN 0 WHEN json_extract(snapshot,'$.reviewRepair.parentVersion')=json_extract(snapshot,'$.authored.version') THEN COALESCE(json_extract(snapshot,'$.reviewRepair.starts'),1) ELSE -1 END)=? AND json_extract(snapshot,'$.reviewRepair.attempt') IS NOT ? AND json_extract(snapshot,'$.validation.status')='revise' AND json_extract(snapshot,'$.validation.contentHash')=? AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(cached),JSON.stringify(lineage),JSON.stringify(snapshot.validation),JSON.stringify((snapshot as any).validationBinding??null),now,job.id,job.attempts,now,cached!.version,repairStarts-1,job.attempts,cached!.version);
  if(!r.changes)throw Error('paused');
 }
 if(reviewFeedback){
  context.request+='\nתקנו את ממצאי הבדיקה העצמאית שבהיסטוריה. שמרו על מטרת השיעור והרמה. הפיקו חבילה מלאה ומתוקנת.';
  if(scope?.slidesOnly)context.request+=' שנו רק את השקפים המסומנים לתיקון בהיסטוריה. שמרו על מזהי השקפים, סדרם וכל תוכן אחר בחבילה.';
  else if(scope)context.request+=' שנו רק את הפריטים שמזהיהם ברשימה replaceOnlyIds שבהיסטוריה. שמרו על כל המזהים, על הסדר, על רמת הקושי של סבבי המשחק ועל כל תוכן אחר בחבילה. אם הממצא מציע להעביר פריט למקום אחר, תקנו את הפריט עצמו במקומו.';
  context.history.push({kind:'independent-review-required-corrections',parentVersion:cached!.version,
   parent:cached!.bundle,findings:reviewFeedback.findings,...(scope?{[scope.slidesOnly?'replaceOnlySlideIds':'replaceOnlyIds']:[...scope.ids.keys()]}:{})});
 }
 const prior=snapshot.authoringDiagnostics;
 const rejections=reviewFeedback&&prior?.version===1&&prior.jobAttempt===job.attempts
  ? prior.rejections.filter(rejection=>rejection.phase==='initial').slice(0,2) : [];
 const phase=reviewFeedback?'review-repair':'initial';
 const diagnosticModel=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(model)?model:'unknown';
 const diagnosticCliVersion=/^(?:codex(?:-cli)? )?\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][a-zA-Z0-9.-]{1,32})?$/.test(cliVersion)?cliVersion:'unknown';
 let runFolder:CompiledRunFolder|undefined;
 const proposal=await generate({context,sourceIds:sources.map(source=>source.id),model,rules,ruleContext,signal,onRunFolder:folder=>{runFolder=folder;},onRejected:({attempt,diagnostic,elapsedMs})=>{
  signal?.throwIfAborted();
  rejections.push({attempt,phase,model:diagnosticModel,cliVersion:diagnosticCliVersion,elapsedMs,diagnostic});
  const now=new Date().toISOString();
  const diagnostics:NativeAuthoringDiagnostics={version:1,jobAttempt:job.attempts,rejections};
  const saved=handle().prepare(`UPDATE native_lesson_jobs
   SET snapshot=json_set(snapshot,'$.authoringDiagnostics',json(?)),updated_at=?
   WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL
   AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`)
   .run(JSON.stringify(diagnostics),now,job.id,job.attempts,now);
  if(!saved.changes)throw Error('paused');
 }});
 signal?.throwIfAborted();
 if(hash(JSON.stringify(bookingGenerationContext(currentAuthoringJob(job).snapshot.brief)))!==instructionalHash)throw Error('paused');
 // Keep the full response schema, but only take replacements at trusted parent IDs.
 const invalid=(candidate:VisualLesson)=>visualLessonProblems(candidate,{durationMin:context.durationMin,sourceAnswers:Object.fromEntries(sources.map(source=>[source.id,source.answers!]))}).length>0;
 let bundle=proposal,scoped=false;
 if(scope)try{bundle=applyRepair(cached!.bundle,proposal,scope);scoped=!invalid(bundle);}catch(error){if(scope.slidesOnly||(error as Error)?.message!=='native_authoring_invalid')throw error;}
 // Tasks and rounds depend on each other (round order, difficulty). When the pieces do not fit, review the complete correction.
 if(scope&&!scoped&&!scope.slidesOnly)bundle=proposal;
 if(invalid(bundle))throw Error('native_authoring_invalid');
 const feedbackPolicyHashForBundle='rules' in policy?feedbackPolicyHash(pinnedRunRules(policy,policyContext)):policy.hash;
 const feedbackPolicyIds=runFolder&&[...new Set([...(scoped?cached?.feedbackPolicyIds??[]:[]),...runFolder.policyIds])];
 const authored={bundle,version:hash(JSON.stringify(bundle)),kind:'fresh-booking-generation',model,cliVersion,
  authoringFingerprint:manifest.fingerprint,sources:sources.map(source=>({id:source.id,sha256:source.documentSha256})),
  rulesHash:hash(JSON.stringify({base:visualAuthoringRules(context),acceptedFeedback:'rules' in policy?feedbackPolicyHash(rules):policy})),
  contextHash:hash(JSON.stringify(context)),memoryHash:memory.hash,feedbackPolicyHash:feedbackPolicyHashForBundle,
  ...(runFolder?{runFolderHash:runFolder.hash,feedbackPolicyIds}:{})};
 if(reviewFeedback&&authored.version===cached!.version){
  // An unchanged repair is a completed repair: record it so a later retry does not spend another model call on it.
  const marked=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.reviewRepair.unchanged',json('true')),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL AND json_extract(snapshot,'$.reviewRepair.parentVersion')=?`).run(new Date().toISOString(),job.id,job.attempts,new Date().toISOString(),cached!.version);
  if(!marked.changes)throw Error('paused');
  throw Error('native_review_revise');
 }
 const now=new Date().toISOString();
 const sql=reviewFeedback?`AND json_extract(snapshot,'$.authored.version')=? AND json_extract(snapshot,'$.reviewRepair.parentVersion')=? AND json_extract(snapshot,'$.reviewRepair.count')=1`:refresh?`AND json_extract(snapshot,'$.authored.version')=? AND json_extract(snapshot,'$.authoringPolicy.hash')=?`:`AND json_extract(snapshot,'$.authored') IS NULL`;
 const snapshotBase=refresh?`json_remove(snapshot,'$.validation','$.validationBinding','$.validationDiagnostics')`:'snapshot';
 const result=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(${snapshotBase},'$.authored',json(?),'$.authoringPolicy',json(?),'$.reviewerPolicy',json(?),'$.studentMemory',json(?)),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND bundle IS NULL ${sql} AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(authored),JSON.stringify(policy),JSON.stringify(reviewerPolicy??null),JSON.stringify(pinnedMemory),now,job.id,job.attempts,now,...(reviewFeedback?[cached!.version,cached!.version]:refresh?[cached!.version,snapshot.authoringPolicy!.hash]:[]));
 if(!result.changes)throw Error('paused');
 return authored;
}
