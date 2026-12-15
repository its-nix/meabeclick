import{createHash}from'node:crypto';
import{mkdtemp,rm}from'node:fs/promises';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{handle}from'../db.ts';
import{factualPinnedMemory,type CompiledMemory}from'../student-memory/store.ts';
import{teachingGuidanceHash}from'./run-folder.ts';
import{VISUAL_LESSON_SCHEMA}from'../../learning/deck/schema.ts';
import type{OutputSchema}from'../lesson/structured-output.ts';
import { tutorAlignment, sealedAlignmentV1, hasAlignmentEvidence, parseGoal } from './review-alignment.ts';
import{curriculumForLevel,templateById,selectPrerequisiteDiagnostics}from'../plans/templates.ts';
import{STATUSES}from'../../plan-status.ts';
import{preparationEvidence}from'./authoring.ts';
import{SUBJECT}from'../../subjects.ts';
import type{VisualLesson}from'../../learning/deck/model.ts';
import{nativeReviewRules,PRE_LESSON_REVIEW_STAGE}from'../../learning/deck/review-rules.ts';
import rendererManifest from'./renderer-manifest.json'with{type:'json'};
import{authorNativeLesson,authoringPolicyNeedsRefresh,currentAuthoringJob,memoryForPreparation,reviewerPolicyForAttempt,type AuthoredLesson,type NativeRepairFeedback}from'./authoring.ts';
import{nativeLessonBookingCurrent,nativeLessonEffectiveTeacher,nativePreparationUnreleased,type NativeLessonJob}from'./jobs.ts';
import{commitNativePreparation}from'./persistence.ts';
import{reviewNativeCandidate,type NativeReviewDependencies,type NativeValidation,type ReviewImage}from'./validation.ts';
export interface PreparationReviewDependencies{
 generate?:(job:NativeLessonJob,reviewFeedback?:NativeRepairFeedback)=>Promise<AuthoredLesson>;
 render?:(bundle:VisualLesson,directory:string,signal?:AbortSignal)=>Promise<ReviewImage[]>;
 review?:typeof reviewNativeCandidate;
 rendererHash?:string;reviewRulesHash?:string;signal?:AbortSignal;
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
// Two things in maths look like links: `\\` separates rows, and `a:b` or `AB:CD` is a ratio.
// Replace both with a visible character, so a real link around them still matches. Leave the
// text as it is where backslashes can still spell a path: a leading pair (unless it is spacing,
// `\\[2pt]`), `\verb`, and `%` comments. Apart from `ws:`, one or two letters before a colon are not a URI scheme;
// the lookbehind also refuses hidden characters, which containsReviewLink removes.
const mathsForLinkCheck=(tex:string)=>/^\s*\\\\(?!\s*\[)|\\verb|(?:^|[^\\])(?:\\\\)*%/.test(tex)?tex
 :tex.replaceAll('\\\\','|').replace(/(?<![a-z]|[^\x20-\x7e])(?!ws:)([a-z]{1,2}):(?![/\\])/giu,'$1|');
const proseForLinkCheck=(text:string)=>text.replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g,math=>math.slice(0,2)+mathsForLinkCheck(math.slice(2,-2))+math.slice(-2));
// Cached lessons predate strict model output. Check all string leaves before rendering
// or serializing, while keeping the exact candidate and its content hash intact.
function allowedReviewValue(value:unknown,schema:OutputSchema,rawTeX=false):boolean{
 if(schema.anyOf)return schema.anyOf.some(branch=>allowedReviewValue(value,branch,rawTeX));
 if(Array.isArray(value))return !!schema.items&&value.every(item=>allowedReviewValue(item,schema.items!));
 if(value!==null&&typeof value==='object'){
  const properties=schema.properties,equation=(value as {type?:unknown}).type==='equation';
  return !!properties&&Object.entries(value).every(([key,item])=>Object.hasOwn(properties,key)&&allowedReviewValue(item,properties[key],equation&&key==='text'));
 }
 if(typeof value==='string')return schema.type==='string'&&!containsReviewLink(rawTeX?mathsForLinkCheck(value):proseForLinkCheck(value));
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
/** Re-resolve catalog identity locally; private prose and database IDs never cross review. */
function reviewEvidence(brief:NativeLessonJob['snapshot']['brief']){
 const units=brief?.level?.match(/([345]) יחידות/u)?.[1]??brief?.questionnaire?.context.bagrutUnits??brief?.familyReported?.bagrutUnits;
 const track=units&&[3,4,5].includes(Number(units))?`math-${units}u`:null;
 const curriculum=(brief?.curriculum??[]).flatMap(selected=>{
  const template=templateById(selected.templateId);if(!template?.curriculum)return [];
  const refs=new Set(selected.skills.filter(s=>!brief?.excludedCurriculumRefs?.includes(s.ref)).map(s=>s.ref));
  const grade=brief?.level?.split(' · ')[0];
  const levels=[...(grade?[grade]:[]),...(template.grades??[])];
  const exams=selected.questionnaires.filter(q=>template.questionnaires?.includes(q));
  const rows=levels.flatMap(level=>(exams.length?exams:[null]).flatMap(questionnaire=>curriculumForLevel({level,questionnaire}).filter(m=>m.templateId===template.id)));
  const entries=exams.length===1?rows:levels.flatMap(level=>curriculumForLevel({level}).filter(m=>m.templateId===template.id));
  const row=entries.find(m=>m.skills.some(s=>refs.has(s.ref)));if(!row)return [];
  // One entry may hold skills of two grades; take each from the first grade that lists it.
  const skills=entries.flatMap(m=>m.skills).filter((s,i,all)=>refs.has(s.ref)&&all.findIndex(other=>other.ref===s.ref)===i);
  const restrictions=[...new Map(rows.flatMap(m=>m.restrictions).map(r=>[`${r.questionnaire}:${r.skillKey}`,r])).values()];
  return [{...row,skills,restrictions:restrictions.filter(r=>refs.has(`${row.templateId}:${r.skillKey}`))}];
 });
 const parsed=(text:unknown)=>parseGoal(text);
 const status=(s:unknown)=>STATUSES.includes(s as typeof STATUSES[number])?s as typeof STATUSES[number]:null;
 const prerequisiteDiagnostics=curriculum.flatMap(m=>selectPrerequisiteDiagnostics({templateId:m.templateId,skillKeys:m.skills.map(s=>s.key)})).filter(d=>!brief?.excludedCurriculumRefs?.includes(d.ref)&&brief?.prerequisiteDiagnostics?.some(r=>r.ref===d.ref)).map(d=>{
  const recorded=brief?.prerequisiteDiagnostics?.find(r=>r.ref===d.ref&&r.targetRefs.some(ref=>d.targetRefs.includes(ref)));
  const saved=status(recorded?.status);
  return {...d,status:saved??'not_checked',kind:saved==='needs_review'?'confirmed-gap':saved&&saved!=='not_checked'?'in-progress':'unassessed'};
 }).filter(d=>!['independent','with_help'].includes(d.status));
 const excludedCurriculum=(brief?.excludedCurriculumRefs??[]).flatMap(ref=>{
  const at=ref.indexOf(':'),template=templateById(ref.slice(0,at));
  const skill=template?.topics.flatMap(t=>t.branches.flatMap(b=>b.skills)).find(s=>s.key===ref.slice(at+1));
  return skill?[{ref,title:skill.title,source:'plan-visibility'}]:[];
 });
 return {track,curriculum,prerequisiteDiagnostics,...(excludedCurriculum.length?{excludedCurriculum}:{}),
  reports:(brief?.reports??[]).slice(0,6).map(r=>({source:'report',coverage:r.coverage?.map(c=>({topic:parsed(c.title),covered:c.covered===true}))??null,skills:(r.skills??[]).map(s=>({topic:parsed(s.skill),status:status(s.status),needsPractice:typeof s.needsPractice==='boolean'?s.needsPractice:null}))})),
  homework:(brief?.homework??[]).slice(0,8).map(h=>({source:'homework',topic:parsed(h.skill),grade:['ok','partial','redo'].includes(h.grade??'')?h.grade:null,submitted:h.submitted===true})),
  practice:(brief?.practice??[]).slice(0,8).map(p=>({source:'game',topic:parsed(p.topic),outcome:['correct','assisted','incorrect','awaiting-review'].includes(p.outcome)?p.outcome:null,mastery:'not-inferred'}))};
}
export function nativeReviewSubmission(input:NativeLessonJob['snapshot'],candidate:AuthoredLesson){
 const snapshot=input as typeof input & {
  reviewRepair?:NativeRepairFeedback; reviewParentValidation?:NativeValidation
 };
 const repair=snapshot.reviewRepair;
 const findings=repair && repair.parentVersion!==candidate.version && Array.isArray(repair.findings) ? repair.findings : [];
 const context={...bookingContext(snapshot.brief),alignment:tutorAlignment(snapshot.brief),evidence:reviewEvidence(snapshot.brief)};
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
 const pinned=snapshot.studentMemory;
 const memory=pinned&&factualPinnedMemory(pinned);
 const withMemory=(pin:CompiledMemory|undefined)=>({...context,failedChecks,...(pin?.itemIds.length?{studentMemory:pin.text}:{})});
 const reviewContext=withMemory(memory);
 // Bind raw inputs locally too. Distinct private requirements must invalidate a cached
 // pass even when their public vocabulary projections happen to be identical.
 const preEvidenceHash=(alignment:unknown)=>hash(JSON.stringify({context:{...bookingContext(snapshot.brief),alignment,failedChecks},feedback,request:snapshot.brief?.request,
  priorKnowledge:snapshot.brief?.priorKnowledge,findings}));
 // Admission may now be invalid; hashing must still detect that change before any cached verdict reuse.
 const brief=snapshot.brief;
 const instructional=brief?{
  subject:brief.subject,level:brief.level,durationMin:brief.durationMin,topic:brief.topic,
  request:brief.request,priorKnowledge:brief.priorKnowledge,readiness:brief.readiness,missing:brief.missing,
  evidence:preparationEvidence(brief),observations:(brief.observations??[]).map(({at,...item})=>item),
  practice:(brief.practice??[]).map(({at,...item})=>item),previousAssignedSourceIds:brief.previousAssignedSourceIds??[]
 }:null;
 const hashContext=(value:typeof reviewContext,pin:CompiledMemory|undefined)=>hash(JSON.stringify({context:value,feedback,instructional,findings,...(pin?{memoryHash:pin.hash}:{})}));
 const contextHash=hashContext(reviewContext,memory);
 return{context:reviewContext,feedback,contextHash,historicalContextHash:pinned!==memory?hashContext(withMemory(pinned),pinned):contextHash,
  sealedV1Hash:()=>preEvidenceHash(sealedAlignmentV1(snapshot.brief)),preEvidenceHash:()=>preEvidenceHash(context.alignment)};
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
  bundle:candidate.bundle,model:candidate.model,images,
  // Sent to the reviewer only. contextHash must stay stable for drafts that were already published.
  context:{...submitted.context,stage:PRE_LESSON_REVIEW_STAGE},feedback:submitted.feedback,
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
 const {signal}=deps;
 signal?.throwIfAborted();
 const rendererHash=deps.rendererHash??rendererManifest.rendererHash,reviewRulesHash=deps.reviewRulesHash??hash(nativeReviewRules());
 if(!digest(rendererHash)||!digest(reviewRulesHash))throw Error('native_review_invalid');
 const generate=deps.generate??((current,feedback)=>authorNativeLesson(current,undefined,undefined,feedback,signal));
 let current=currentAuthoringJob(job),candidate=(current.snapshot as any).authored as AuthoredLesson|undefined;
 const effectiveTeacher=nativeLessonEffectiveTeacher(current);
 if(!candidate||authoringPolicyNeedsRefresh(current))candidate=await generate(current);
 signal?.throwIfAborted();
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
    if(bound||bindingMatches(binding,report,submitted.historicalContextHash)||bindingMatches(binding,report,submitted.sealedV1Hash())||bindingMatches(binding,report,submitted.preEvidenceHash()))return{...candidate,validation:report};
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
  // Renderer changes re-review unsealed work when it next runs, using the existing candidate.
  if(!bound||binding?.rendererHash!==rendererHash||binding.reviewRulesHash!==reviewRulesHash||
   binding.runFolderHash!==undefined&&(binding.runFolderHash!==teachingGuidanceHash(ruleContext,rules)||
    binding.feedbackPolicyIds!==undefined&&JSON.stringify(binding.feedbackPolicyIds)!==JSON.stringify(rules.map(rule=>rule.id))))report=undefined;
  if(!allowedReviewValue(candidate.bundle,VISUAL_LESSON_SCHEMA))throw Error('native_review_input');
  if(submitted.context.alignment.goal.status!=='verified'||submitted.context.alignment.priorKnowledge.status!=='verified')throw Error('native_review_blocked');
  if(!report){
   const directory=await mkdtemp(join(tmpdir(),'mea-preparation-review-'));
   try{
    const reviewCandidate=candidate;
    report=await reviewPreparedCandidate({candidate:reviewCandidate,submitted,policy:{context:ruleContext,rules},directory,reviewOptions:{signal},beforeReview(){
     current=currentAuthoringJob(job);
     if(!nativeLessonBookingCurrent(job)||!nativeLessonBookingCurrent(current)||nativeLessonEffectiveTeacher(current)!==effectiveTeacher||!nativePreparationUnreleased(current)||nativeReviewSubmission(current.snapshot,reviewCandidate).contextHash!==submitted.contextHash)throw Error('paused');
    }},deps);
    signal?.throwIfAborted();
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
  // The one repair is spent once its candidate replaced this one. A reservation still naming this candidate was
  // interrupted before producing a reviewed candidate; authorNativeLesson re-runs it within MAX_REPAIR_STARTS.
  const repair=(current.snapshot as any).reviewRepair;
  if(round===1||(repair?.count??0)>=1&&(repair.parentVersion!==candidate.version||repair.unchanged===true))throw Error('native_review_revise');
  candidate=await generate(current,{parentVersion:candidate.version,findings:report.findings});
  signal?.throwIfAborted();
 }
 throw Error('native_review_revise');
}
