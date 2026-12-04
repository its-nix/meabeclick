import{createHash}from'node:crypto';
import{mkdtemp,rm}from'node:fs/promises';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{handle}from'../db.ts';
import{teachingGuidanceHash}from'./run-folder.ts';
import{VISUAL_LESSON_SCHEMA}from'../../learning/deck/schema.ts';
import type{OutputSchema}from'../lesson/structured-output.ts';
import { tutorAlignment, sealedAlignmentV1, hasAlignmentEvidence } from './review-alignment.ts';
import{SUBJECT}from'../../subjects.ts';
import type{VisualLesson}from'../../learning/deck/model.ts';
import{nativeReviewRules}from'../../learning/deck/review-rules.ts';
import rendererManifest from'./renderer-manifest.json'with{type:'json'};
import{authorNativeLesson,authoringPolicyNeedsRefresh,currentAuthoringJob,memoryForPreparation,reviewerPolicyForAttempt,type AuthoredLesson,type NativeRepairFeedback}from'./authoring.ts';
import{nativeLessonBookingCurrent,nativeLessonEffectiveTeacher,nativePreparationUnreleased,type NativeLessonJob}from'./jobs.ts';
import{commitNativePreparation}from'./persistence.ts';
import{reviewNativeCandidate,type NativeReviewDependencies,type NativeValidation,type ReviewImage}from'./validation.ts';
export interface PreparationReviewDependencies{
 generate?:(job:NativeLessonJob,reviewFeedback?:NativeRepairFeedback)=>Promise<AuthoredLesson>;
 render?:(bundle:VisualLesson,directory:string,signal?:AbortSignal)=>Promise<ReviewImage[]>;
 review?:typeof reviewNativeCandidate;
 rendererHash?:string;reviewRulesHash?:string;
}
interface ValidationBinding{version:1;contentHash:string;evidenceHash:string;rendererHash:string;reviewRulesHash:string;contextHash:string;runFolderHash?:string;feedbackPolicyIds?:number[]}
const checks=['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed']as const;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function validReport(report:NativeValidation,candidate:AuthoredLesson,images?:ReviewImage[]){
 if(!report||report.version!==1||!['pass','revise','blocked'].includes(report.status)||report.contentHash!==candidate.version||report.model!==candidate.model||report.provider!=='openai'||report.session!=='fresh'||![report.contentHash,report.rulesHash,report.evidenceHash].every(digest)||report.runFolderHash!==undefined&&!digest(report.runFolderHash)||!Array.isArray(report.findings)||!Array.isArray(report.reviewedImages)||new Set(report.reviewedImages).size!==report.reviewedImages.length||!report.checks||checks.some(k=>typeof report.checks[k]!=='boolean'))throw Error('native_review_invalid');
 if(report.status==='pass'&&(checks.some(k=>!report.checks[k])||report.findings.some(f=>f.severity!=='minor')||!report.reviewedImages.length||images&&(images.length!==report.reviewedImages.length||images.some(i=>!report.reviewedImages.includes(i.name)))))throw Error('native_review_invalid');
}
function containsReviewLink(text: string) {
 // Inspect a normalized copy only. URL parsers also discard tabs/newlines in a scheme.
 const value = text.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2060\ufeff]/gu, '');
 // Network paths, bare hostnames and RFC 3986 schemes (including opaque URIs).
 // A plain prose label followed by a colon and space is still valid lesson text.
 return /(?:[/\\]{2}(?=[^\s])|www\.|[a-z][a-z0-9+.\-]*:(?=[^\s])|(?:https?|mailto|file|data|tel|sms|urn|javascript):)/iu.test(value)
  || /%(?:25)*(?:3a|2f|5c)|&(?:colon|sol|bsol|#0*(?:47|58|92)|#x0*(?:2f|3a|5c));/iu.test(value)
  || /(?:[a-z0-9-]+\.)+[a-z]{2,}(?![\p{L}\p{N}])/iu.test(value);
}
// Cached lessons predate strict model output. Check all string leaves before rendering
// or serializing, while keeping the exact candidate and its content hash intact.
function allowedReviewValue(value:unknown,schema:OutputSchema):boolean{
 if(schema.anyOf)return schema.anyOf.some(branch=>allowedReviewValue(value,branch));
 if(Array.isArray(value))return !!schema.items&&value.every(item=>allowedReviewValue(item,schema.items!));
 if(value!==null&&typeof value==='object'){
  const properties=schema.properties;
  return !!properties&&Object.entries(value).every(([key,item])=>Object.hasOwn(properties,key)&&allowedReviewValue(item,properties[key]));
 }
 if(typeof value==='string')return schema.type==='string'&&!containsReviewLink(value);
 if(value===null)return schema.type==='null';
 return typeof value===schema.type||(schema.type==='integer'&&Number.isInteger(value));
}
function bookingContext(brief: NativeLessonJob['snapshot']['brief']){
 const level=brief?.level;
 const knownLevel=/^(?:כיתה (?:א–ב|ג–ד|ה–ו|[א-ט]|י[אב]?)(?: · [345] יחידות)?|[345] יחידות)$/u;
 return {subject:brief?.subject===SUBJECT?SUBJECT:null,
  level:typeof level==='string'&&knownLevel.test(level)?level:null,
  durationMin:[45,90,135].includes(brief?.durationMin??0)?brief!.durationMin:null};
}
export function nativeReviewSubmission(input:NativeLessonJob['snapshot'],candidate:AuthoredLesson){
 const snapshot=input as typeof input & {
  reviewRepair?:NativeRepairFeedback; reviewParentValidation?:NativeValidation
 };
 const repair=snapshot.reviewRepair;
 const findings=repair && repair.parentVersion!==candidate.version && Array.isArray(repair.findings) ? repair.findings : [];
 const context={...bookingContext(snapshot.brief),alignment:tutorAlignment(snapshot.brief)};
 // Historical findings can contain private text in EVERY field, including target and severity.
 // Return candidate-relative positions and exact server-defined check names only.
 const sections={slides:candidate.bundle.slides,tasks:candidate.bundle.tasks,homework:candidate.bundle.homework,games:candidate.bundle.games};
 const feedback=findings.map(finding=>{
  for(const [section,items] of Object.entries(sections)){
   const index=items.findIndex(item=>item.id===finding?.target);
   if(index>=0)return{section,position:index+1};
  }
  return{section:'lesson'};
 });
 const parent=snapshot.reviewParentValidation;
 const failedChecks=findings.length && parent?.contentHash===repair?.parentVersion
  ? checks.filter(key=>parent?.checks?.[key]===false):[];
 const memory=snapshot.studentMemory;
 const reviewContext={...context,failedChecks,...(memory?.itemIds.length?{studentMemory:memory.text}:{})};
 // Bind raw inputs locally too. Distinct private requirements must invalidate a cached
 // pass even when their public vocabulary projections happen to be identical.
 const contextHashFor=(alignment:unknown,pinned?:typeof memory)=>hash(JSON.stringify({
  context:{...context,alignment,failedChecks,...(pinned?.itemIds.length?{studentMemory:pinned.text}:{})},
  feedback,request:snapshot.brief?.request,priorKnowledge:snapshot.brief?.priorKnowledge,findings,
  ...(pinned?{memoryHash:pinned.hash}:{})
 }));
 return{context:reviewContext,feedback,contextHash:contextHashFor(context.alignment,memory),
  sealedV1Hash:()=>contextHashFor(sealedAlignmentV1(snapshot.brief))};
}
function bindingMatches(binding:ValidationBinding|undefined,report:NativeValidation,contextHash:string){return !!binding&&binding.version===1&&binding.contentHash===report.contentHash&&binding.evidenceHash===report.evidenceHash&&binding.reviewRulesHash===report.rulesHash&&binding.runFolderHash===report.runFolderHash&&JSON.stringify(binding.feedbackPolicyIds)===JSON.stringify(report.feedbackPolicyIds)&&binding.contextHash===contextHash&&digest(binding.rendererHash);}
async function renderReviewEvidence(bundle:VisualLesson,directory:string,signal?:AbortSignal){
 const {exportNativeBundle}=await import('./bundle.ts');
 const {renderStudentEvidence}=await import('./player-evidence.ts');
 const native=await exportNativeBundle({bundle,activityBaseUrl:'https://review.invalid/app/activities'},{evidenceDirectory:join(directory,'native'),signal});
 signal?.throwIfAborted();
 return [...native.reviewImages,...await renderStudentEvidence(bundle,join(directory,'student'),{signal})];
}

/** Independent review only. The caller owns any storage or publication. */
export async function reviewPreparedCandidate(input:{
 candidate:AuthoredLesson; submitted:ReturnType<typeof nativeReviewSubmission>;
 policy:ReturnType<typeof reviewerPolicyForAttempt>; directory:string;
 reviewOptions?:NativeReviewDependencies; beforeReview?:()=>void;
},deps:Pick<PreparationReviewDependencies,'render'|'review'|'reviewRulesHash'>={}):Promise<NativeValidation>{
 const {candidate,submitted,policy,directory,reviewOptions,beforeReview}=input;
 if(candidate.version!==hash(JSON.stringify(candidate.bundle))||!candidate.model)throw Error('native_review_invalid');
 if(!allowedReviewValue(candidate.bundle,VISUAL_LESSON_SCHEMA))throw Error('native_review_input');
 if(submitted.context.alignment.goal.status!=='verified'||submitted.context.alignment.priorKnowledge.status!=='verified')throw Error('native_review_blocked');
 reviewOptions?.signal?.throwIfAborted();
 const images=await(deps.render??renderReviewEvidence)(candidate.bundle,directory,reviewOptions?.signal);
 reviewOptions?.signal?.throwIfAborted();
 beforeReview?.();
 const report=await(deps.review??reviewNativeCandidate)({
  bundle:candidate.bundle,model:candidate.model,images,context:submitted.context,feedback:submitted.feedback,
  ruleContext:policy.context,rules:policy.rules,
 },reviewOptions);
 validReport(report,candidate,images);
 if(report.status==='pass'&&!hasAlignmentEvidence(submitted.context.alignment,candidate.bundle))throw Error('native_review_blocked');
 if(report.rulesHash!==(deps.reviewRulesHash??hash(nativeReviewRules())))throw Error('native_review_invalid');
 return report;
}
function saveReport(job:NativeLessonJob,candidate:AuthoredLesson,report:NativeValidation,binding:ValidationBinding,effectiveTeacher:number|null){
 return commitNativePreparation(()=>{
 const current=currentAuthoringJob(job);
 if(!nativeLessonBookingCurrent(job)||!nativeLessonBookingCurrent(current)||!nativePreparationUnreleased(current)||
  nativeLessonEffectiveTeacher(current)!==effectiveTeacher||JSON.stringify((current.snapshot as any).authored)!==JSON.stringify(candidate)||
  nativeReviewSubmission(current.snapshot,candidate).contextHash!==binding.contextHash)throw Error('paused');
 const now=new Date().toISOString();
 const saved=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.validation',json(?),'$.validationBinding',json(?)),updated_at=? WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND json_extract(snapshot,'$.authored.version')=? AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`).run(JSON.stringify(report),JSON.stringify(binding),now,job.id,job.attempts,now,candidate.version);
 if(!saved.changes)throw Error('paused');
 });
}
/** Creator -> independent fresh reviewer -> at most one creator repair. No publication happens here. */
export async function prepareReviewedNativeLesson(job:NativeLessonJob,deps:PreparationReviewDependencies={}):Promise<AuthoredLesson>{
 const rendererHash=deps.rendererHash??rendererManifest.rendererHash,reviewRulesHash=deps.reviewRulesHash??hash(nativeReviewRules());
 if(!digest(rendererHash)||!digest(reviewRulesHash))throw Error('native_review_invalid');
 const generate=deps.generate??((current,feedback)=>authorNativeLesson(current,undefined,undefined,feedback));
 let current=currentAuthoringJob(job),candidate=(current.snapshot as any).authored as AuthoredLesson|undefined;
 const effectiveTeacher=nativeLessonEffectiveTeacher(current);
 if(!candidate||authoringPolicyNeedsRefresh(current))candidate=await generate(current);
 current=currentAuthoringJob(job);
 // Older unpublished drafts can be reviewed with memory. Keep sealed receipts reproducible.
 if(!current.bundle&&!current.snapshot.studentMemory){
  const memory=memoryForPreparation(current),now=new Date().toISOString();
  const saved=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.studentMemory',json(?))
   WHERE id=? AND attempts=? AND state='preparing' AND lease_until>? AND bundle IS NULL
   AND json_type(snapshot,'$.studentMemory') IS NULL AND json_extract(snapshot,'$.authored.version')=?
   AND EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=booking_id AND b.student_id=native_lesson_jobs.student_id AND b.status='confirmed')`)
   .run(JSON.stringify(memory),current.id,current.attempts,now,candidate.version);
  if(!saved.changes)throw Error('paused');
  current=currentAuthoringJob(job);
 }
 const {context:ruleContext,rules}=reviewerPolicyForAttempt(current);
 for(let round=0;round<2;round++){
  current=currentAuthoringJob(job);
  if((current.snapshot as any).authored?.version!==candidate.version||candidate.version!==hash(JSON.stringify(candidate.bundle))||!candidate.model)throw Error('native_review_invalid');
  let report=(current.snapshot as any).validation as NativeValidation|undefined;
  const binding=(current.snapshot as any).validationBinding as ValidationBinding|undefined,submitted=nativeReviewSubmission(current.snapshot,candidate),pending=(current.bundle as any)?.pendingPublication;
  if(pending&&pending.sourceVersion!==candidate.version)throw Error('native_review_invalid');
  if(report?.contentHash!==candidate.version)report=undefined;
  if(report)validReport(report,candidate);
  const bound=report&&bindingMatches(binding,report,submitted.contextHash);
  // An upgrade may re-render an unpublished candidate, but must never approve new visuals for already sealed old files.
  if(pending){
   if(report?.status==='pass'){
    if(bound||bindingMatches(binding,report,submitted.sealedV1Hash()))return{...candidate,validation:report};
    // Previously sealed files retain their exact historical receipt. This compatibility hash stays local.
    const snapshot=current.snapshot as any,repair=snapshot.reviewRepair;
    const context={brief:snapshot.brief??null,acceptedGuidance:snapshot.authoringPolicy??null};
    const feedback=repair?.parentVersion&&repair.parentVersion!==candidate.version?(repair.findings??[]):[];
    if(bindingMatches(binding,report,hash(JSON.stringify({context,feedback}))))return{...candidate,validation:report};
    // The intermediate privacy format projected booking fields but kept finding prose.
    const oldFeedback=feedback.map(({severity,target,issue,requestedChange}:NativeValidation['findings'][number])=>({severity,target,issue,requestedChange}));
    if(bindingMatches(binding,report,hash(JSON.stringify({context:bookingContext(snapshot.brief),feedback:oldFeedback}))))return{...candidate,validation:report};
   }
   throw Error('native_review_blocked');
  }
  if(!bound||binding?.rendererHash!==rendererHash||binding.reviewRulesHash!==reviewRulesHash||
   binding.runFolderHash!==undefined&&(binding.runFolderHash!==teachingGuidanceHash(ruleContext,rules)||
    binding.feedbackPolicyIds!==undefined&&JSON.stringify(binding.feedbackPolicyIds)!==JSON.stringify(rules.map(rule=>rule.id))))report=undefined;
  if(!allowedReviewValue(candidate.bundle,VISUAL_LESSON_SCHEMA))throw Error('native_review_input');
  if(submitted.context.alignment.goal.status!=='verified'||submitted.context.alignment.priorKnowledge.status!=='verified')throw Error('native_review_blocked');
  if(!report){
   const directory=await mkdtemp(join(tmpdir(),'mea-preparation-review-'));
   try{
    const reviewCandidate=candidate;
    report=await reviewPreparedCandidate({candidate:reviewCandidate,submitted,policy:{context:ruleContext,rules},directory,beforeReview(){
     current=currentAuthoringJob(job);
     if(nativeReviewSubmission(current.snapshot,reviewCandidate).contextHash!==submitted.contextHash)throw Error('paused');
    }},deps);
    if(nativeReviewSubmission(currentAuthoringJob(job).snapshot,candidate).contextHash!==submitted.contextHash)throw Error('paused');
    saveReport(job,candidate,report,{version:1,contentHash:candidate.version,evidenceHash:report.evidenceHash,rendererHash,reviewRulesHash,contextHash:submitted.contextHash,runFolderHash:report.runFolderHash,feedbackPolicyIds:report.feedbackPolicyIds},effectiveTeacher);
   }catch(e){
    const error=e as {kind?:string;message?:string;meta?:{taskId?:string;state?:string;surface?:string;viewport?:number}};
    const kind=error.kind??error.message??'';
    if(/^native_player_[a-z_]+$/.test(kind)||kind==='native_text_overflow'){
     const current=currentAuthoringJob(job),meta=error.meta??{},diagnostic={kind,contentHash:candidate.version,rendererHash,checkedBy:'deterministic-renderer',target:typeof meta.taskId==='string'?meta.taskId.slice(0,200):'lesson',state:typeof meta.state==='string'?meta.state.slice(0,80):null,viewport:Number.isFinite(meta.viewport)?meta.viewport:null};
     const saved=handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.validationDiagnostics',json(?)) WHERE id=? AND state='preparing' AND attempts=? AND lease_until>? AND json_extract(snapshot,'$.authored.version')=?`).run(JSON.stringify(diagnostic),job.id,current.attempts,new Date().toISOString(),candidate.version);
     if(!saved.changes)throw Error('paused');
    }
    throw e;
   }finally{await rm(directory,{recursive:true,force:true});}
  }
  if(report.status==='pass')return{...candidate,validation:report};
  if(report.status==='blocked')throw Error('native_review_blocked');
  current=currentAuthoringJob(job);
  if(((current.snapshot as any).reviewRepair?.count??0)>=1||round===1)throw Error('native_review_revise');
  candidate=await generate(current,{parentVersion:candidate.version,findings:report.findings});
 }
 throw Error('native_review_revise');
}
