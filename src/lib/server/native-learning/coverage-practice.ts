/** Private replacements for report coverage. Original files, assignments and results are retained. */
import {execFileSync} from 'node:child_process';
import {engineBin} from '../lesson/engine.ts';
import {visualAuthoringRules} from '../../learning/deck/rules.ts';
import authoringManifest from './authoring-manifest.json' with {type:'json'};
import rendererManifest from './renderer-manifest.json' with {type:'json'};
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handle,inTransaction} from '../db.ts';
import {visualLessonProblems,GAME_MIN_ROUNDS,GAME_MAX_ROUNDS,type VisualLesson} from '../../learning/deck/model.ts';
import {officialQuestion} from '../lesson/official-questions.ts';
import {generateVisualLesson} from '../lesson/visual-generation.ts';
import {reviewNativeCandidate,type NativeValidation,type ReviewImage} from './validation.ts';
import {nativeReviewRules} from '../../learning/deck/review-rules.ts';
import {readFeedbackSnapshot,feedbackVisualEvidence,FEEDBACK_DOC,type FeedbackSnapshot} from '../learning-feedback/google.ts';
import {readHomeworkApproval,sameHomeworkApproval,type HomeworkApproval} from './homework-approval.ts';
import type {NativeBundleReceipt} from './bundle.ts';
import type {GamesFileReceipt} from './register.ts';
import {acceptedCopy} from './game-versions.ts';
import {feedbackPolicyHash,feedbackRules,selectRunRules,type FeedbackRule,type RunRuleContext} from '../learning-feedback/rules.ts';
import {bookingForReport,coverageHistory,planForReport,reportForBooking} from '../reports/store.ts';
import {nodeInPlan} from '../plans/store.ts';
import {parseFoundationRef} from '../plans/templates.ts';
import {getNativeLessonJob} from './jobs.ts';
import {bookingRuleContext} from './rule-context.ts';
import {teachingGuidanceHash,type CompiledRunFolder} from './run-folder.ts';
const reviewChecks=['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'] as const;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
type PracticePolicy = {context:RunRuleContext;rules:FeedbackRule[];hash:string};
type PracticePolicies = {generator:PracticePolicy;reviewer:PracticePolicy;homeworkReviewer:PracticePolicy};

function practicePolicies(bookingId:number,objectiveIds:Iterable<string>):PracticePolicies {
 const booking=bookingForReport(bookingId),report=reportForBooking(bookingId);
 const coverage=report&&coverageHistory(report.id).at(-1)?.coverage;
 const plan=booking&&planForReport(booking);
 const job=getNativeLessonJob(bookingId);
 const brief=job?.snapshot.brief??{version:1 as const,subject:null,level:null,durationMin:null,
  topic:null,readiness:'unknown' as const,missing:[],observations:[]};
 const active=feedbackRules(true);
 const scope={...bookingRuleContext({...brief,subject:brief.subject??job?.snapshot.subject??null,
  level:brief.level??job?.snapshot.level??null},'generator',['homework','game']),
  skillKeys:[] as string[]};
 if(plan&&coverage?.source==='native'){
  scope.skillKeys=[...new Set([...objectiveIds].flatMap(id=>{
   const nodeId=coverage.objectiveSkills?.[id];
   const node=nodeId==null?null:nodeInPlan(plan.id,nodeId);
   if(node?.kind!=='skill'||node.visibility==='hidden')return [];
   for(let parent=node.parent_id;parent!==null;){
    const ancestor=nodeInPlan(plan.id,parent);
    if(!ancestor||ancestor.visibility==='hidden')return [];
    parent=ancestor.parent_id;
   }
   return [parseFoundationRef(node.key)?node.key:plan.template_id+':'+node.key];
  }))].sort();
 }
 function pin(context:RunRuleContext):PracticePolicy {
  const rules=selectRunRules(context,active);
  return {context,rules,hash:feedbackPolicyHash(rules)};
 }
 return {generator:pin(scope),reviewer:pin({...scope,role:'reviewer'}),
  homeworkReviewer:pin({...scope,role:'reviewer',artifactTypes:['homework']})};
}

const samePolicy=(a:PracticePolicy|undefined,b:PracticePolicy)=>a?.hash===b.hash&&hash(a.context)===hash(b.context);
const samePolicies=(a:PracticePolicies|undefined,b:PracticePolicies)=>!!a&&
 samePolicy(a.generator,b.generator)&&samePolicy(a.reviewer,b.reviewer)&&samePolicy(a.homeworkReviewer,b.homeworkReviewer);
function folderMatches(policy:PracticePolicy,folderHash:string|undefined,ids:number[]|undefined){
 return folderHash===teachingGuidanceHash(policy.context,policy.rules)&&Array.isArray(ids)&&hash(ids)===hash(policy.rules.map(rule=>rule.id));
}
/** homeworkFolderId: the actual Drive parent of a retained original Doc when it differs from reviewFolderId. */
export type PracticeReceipt = NativeBundleReceipt & {homeworkFolderId?:string};
export interface CoveragePractice {policies?:PracticePolicies;bundle:VisualLesson;version:string;model:string;contextHash:string;rulesHash:string;review:NativeValidation;receipt:PracticeReceipt;games:GamesFileReceipt|null;homeworkApproval:HomeworkApproval;token:string;replaceHomework:boolean;replaceGames:boolean;retainedPractice?:true;coverage:{taughtObjectives:VisualLesson['objectives'];diagnosticObjectives:VisualLesson['objectives'];provenance:string};docReviews?:Array<{approval:HomeworkApproval;review:NativeValidation|null;error?:string;snapshotHash?:string;contextHash?:string;images?:Array<{name:string;sha256:string}>}>;generation?:{kind:string;cliVersion:string;authoringFingerprint:string;rendererHash:string;runFolder?:CompiledRunFolder}}
export interface CoveragePracticeDeps {
 generate?:typeof generateVisualLesson;
 render?:(bundle:VisualLesson,directory:string)=>Promise<ReviewImage[]>;
 review?:typeof reviewNativeCandidate;
 publish?:(bundle:VisualLesson,key:string)=>Promise<{receipt:PracticeReceipt;games:GamesFileReceipt|null}>;
 readDoc?:typeof readHomeworkApproval;
 nativeSnapshot?:(docId:string)=>Promise<FeedbackSnapshot>;
 nativeEvidence?:(snapshot:FeedbackSnapshot,directory:string)=>Promise<ReviewImage[]>;
}
export function coveragePractice(releaseId:string):{state:string;candidate:CoveragePractice|null}|null{
 const row=handle().prepare('SELECT state,candidate FROM native_practice_candidates WHERE release_id=?').get(releaseId);
 return row?{state:String(row.state),candidate:row.candidate?JSON.parse(String(row.candidate)):null}:null;
}
const policyObjectives=(candidate:CoveragePractice)=>[...candidate.coverage.taughtObjectives,...candidate.coverage.diagnosticObjectives].map(objective=>objective.id);
export function practicePolicyCurrent(bookingId:number,candidate:CoveragePractice):boolean{
 return !!candidate.coverage&&samePolicies(candidate.policies,practicePolicies(bookingId,policyObjectives(candidate)));
}
function homeworkWasPublished(candidate:CoveragePractice):boolean{
 return !!handle().prepare('SELECT 1 FROM native_homework_documents WHERE doc_id=?').get(candidate.homeworkApproval.docId);
}
function archivedPractice(bookingId:number,releaseId:string):CoveragePractice[]{
 // The active coverage epoch stays the same. Suffixed keys retain only the artifacts that were already assigned.
 return handle().prepare("SELECT candidate FROM native_practice_candidates WHERE booking_id=? AND release_id GLOB ? AND state='approved' ORDER BY rowid DESC")
  .all(bookingId,`${releaseId}~*`).map(row=>JSON.parse(String(row.candidate)));
}
export function publishedPractice(bookingId:number,studentId:number,releaseId:string,materialId:string,kind:'homework'|'games'){
 return archivedPractice(bookingId,releaseId).find(candidate=>kind==='homework'
  ?candidate.replaceHomework&&!!handle().prepare('SELECT 1 FROM native_homework_documents WHERE material_id=? AND student_id=? AND doc_id=?')
    .get(materialId,studentId,candidate.homeworkApproval.docId)
  :candidate.replaceGames&&!!candidate.games&&!!handle().prepare(`SELECT 1 FROM native_games g WHERE g.material_id=? AND g.booking_id=? AND g.student_id=? AND g.source_file_id=? AND ${acceptedCopy('g')}`)
    .get(materialId,bookingId,studentId,candidate.games.id,candidate.games.sha256));
}
function clearPrivateCandidate(bookingId:number,releaseId:string,c:CoveragePractice,policies:PracticePolicies,state:'review'|'approved'='review'){
 inTransaction(()=>{
  const db=handle(),history=archivedPractice(bookingId,releaseId);
  const replaceHomework=c.replaceHomework&&homeworkWasPublished(c)&&
   !history.some(prior=>prior.replaceHomework&&prior.homeworkApproval.docId===c.homeworkApproval.docId);
  const replaceGames=c.replaceGames&&!!(c.games&&db.prepare(
   `SELECT 1 FROM native_games g WHERE g.booking_id=? AND g.source_file_id=? AND ${acceptedCopy('g')}`
  ).get(bookingId,c.games.id,c.games.sha256))&&
   !history.some(prior=>prior.replaceGames&&prior.games?.id===c.games?.id&&prior.games?.sha256===c.games?.sha256);
  if(replaceHomework||replaceGames)db.prepare("INSERT OR IGNORE INTO native_practice_candidates(release_id,booking_id,state,candidate) VALUES (?,?,'approved',?)")
   .run(`${releaseId}~${c.token}`,bookingId,JSON.stringify({...c,replaceHomework,replaceGames}));
  const compatible=samePolicy(c.policies?.generator,policies.generator);
  const result=db.prepare(`UPDATE native_practice_candidates
   SET state='failed',candidate=NULL,preparation=CASE WHEN ?=1 THEN preparation ELSE NULL END,error='practice_policy_changed'
   WHERE release_id=? AND booking_id=? AND state=? AND candidate=?`).run(Number(compatible),releaseId,bookingId,state,JSON.stringify(c));
  if(!result.changes)throw Error('practice_approval_changed');
  const gameFile=c.replaceGames?c.games?.id??null:null;
  db.prepare(`DELETE FROM report_material_authorizations AS a WHERE booking_id=? AND receipt_release=? AND revoked=0
   AND NOT EXISTS(SELECT 1 FROM native_homework_documents h WHERE h.material_id=a.material_id AND h.doc_id=?)
   AND NOT EXISTS(SELECT 1 FROM native_games g WHERE g.material_id=a.material_id AND g.booking_id=a.booking_id
    AND (? IS NULL OR (g.source_file_id=? AND ${acceptedCopy('g')})))`)
   .run(bookingId,releaseId,c.homeworkApproval.docId,gameFile,gameFile,c.games?.sha256??null);
 },'immediate');
}
export function practiceActivityPath(bookingId:number,releaseId:string,version:string){
 return `/app/native-review-activities/${bookingId}~${releaseId}~${version}`;
}
export function practiceActivityRef(id:string){
 const match=/^([1-9]\d{0,14})~(report-[a-f0-9]{16})~([a-f0-9]{64})$/.exec(id);
 return match?{bookingId:Number(match[1]),releaseId:match[2],version:match[3]}:null;
}
export function practiceActivitySource(bookingId:number,releaseId:string,version:string){
 if(!/^report-[a-f0-9]{16}$/.test(releaseId)||!/^[a-f0-9]{64}$/.test(version))return null;
 const state=coveragePractice(releaseId);
 const candidate=state?.candidate&&['review','approved'].includes(state.state)&&state.candidate.version===version&&
  handle().prepare('SELECT 1 FROM native_practice_candidates WHERE release_id=? AND booking_id=?').get(releaseId,bookingId)
  ?state.candidate:archivedPractice(bookingId,releaseId).find(candidate=>candidate.version===version);
 return candidate?{bundle:candidate.bundle,version}:null;
}
/** The approved practice receipt for this booking's Doc. With sourceHash, only that exact receipt matches. Coverage releases may
 * retain one Doc ID, so the booking's active release wins, then its archived assignments, then earlier releases (newest first). */
export function practiceHomework(bookingId:number,docId:string,sourceHash?:string):CoveragePractice|null{
 const db=handle(),active=db.prepare('SELECT release_id FROM lesson_deliveries WHERE booking_id=?').get(bookingId)?.release_id;
 let rank=3,found:CoveragePractice|null=null;
 for(const row of db.prepare("SELECT release_id,candidate FROM native_practice_candidates WHERE booking_id=? AND state='approved' ORDER BY rowid DESC").all(bookingId)){
  const c=JSON.parse(String(row.candidate)) as CoveragePractice,release=String(row.release_id);
  if(!c.replaceHomework||c.receipt.homework.id!==docId||(sourceHash!==undefined&&c.receipt.sourceHash!==sourceHash))continue;
  const r=active==null?2:release===active?0:release.startsWith(`${active}~`)?1:2;
  if(r<rank){rank=r;found=c;}
 }
 return found;
}
/** Same contract as publication and independent review: official source blocks are checked against their official answers. */
export function practiceBundleProblems(bundle:VisualLesson):string[]{
 const sourceAnswers:Record<string,Record<string,string>>={};
 for(const id of new Set(bundle.slides.flatMap(s=>s.blocks.flatMap(b=>b.sourceId?[b.sourceId]:[])))){
  const answers=officialQuestion(id)?.answers;if(!answers)return ['practice_source_unverified'];sourceAnswers[id]=answers;
 }
 return visualLessonProblems(bundle,{sourceAnswers});
}
const HOMEWORK_MAX_ITEMS=6; // visualLessonProblems: lesson.homework holds 1–6 items.
const suitable=(tasks:Array<{objectiveId:string}>,covered:Set<string>)=>tasks.length>0&&tasks.every(t=>covered.has(t.objectiveId));
const suitablePractice=(bundle:VisualLesson,covered:Set<string>)=>suitable(bundle.homework,covered)&&bundle.games.every(game=>suitable(game.rounds,covered));
const scopeMatches=(bundle:VisualLesson,allowed:Set<string>)=>[...bundle.objectives.map(o=>o.id),...[...bundle.slides,...bundle.tasks,...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].map(t=>t.objectiveId)].every(id=>allowed.has(id));
/** Keep suitable task/round IDs. Only the missing work comes from the normal structured generator. */
export function coveredPracticeBundle(parent:VisualLesson,covered:Set<string>,proposal?:VisualLesson,diagnostic:Set<string>=new Set()):VisualLesson{
 const allowed=new Set([...covered,...diagnostic]);
 const reusable=new Set([...covered].filter(id=>!diagnostic.has(id)));
 const result=structuredClone(proposal??parent);
 result.objectives=parent.objectives.filter(o=>allowed.has(o.id));
 const homework=parent.homework.filter(t=>reusable.has(t.objectiveId));
 if(homework.length+diagnostic.size>HOMEWORK_MAX_ITEMS||
   parent.games.some(game=>game.rounds.filter(t=>reusable.has(t.objectiveId)).length+diagnostic.size>GAME_MAX_ROUNDS))throw Error('practice_item_limit');
 const missingHomework=Math.max(0,parent.homework.length-homework.length);
 if(missingHomework&&!proposal)throw Error('practice_generation_required');
 // Generated diagnostic questions take the free slots first, so a diagnostic choice does not push practice past its limits.
 const diagnosticFirst=<T extends {objectiveId:string}>(tasks:T[])=>{
  const first=new Map<string,T>(),remaining:T[]=[];
  for(const task of tasks){
   if(!allowed.has(task.objectiveId))continue;
   if(diagnostic.has(task.objectiveId)&&!first.has(task.objectiveId))first.set(task.objectiveId,task);
   else remaining.push(task);
  }
  return [...first.values(),...remaining];
 };
 result.homework=[...homework,...diagnosticFirst(proposal?.homework??[]).slice(0,missingHomework).map((t,n)=>({...t,id:`coverage-homework-${n+1}`}))];
 if(result.homework.length<parent.homework.length)throw Error('practice_generation_required');
 result.games=parent.games.map((g,i)=>{
  const rounds=g.rounds.filter(t=>reusable.has(t.objectiveId));
  const missing=Math.max(0,GAME_MIN_ROUNDS-rounds.length);
  if(missing&&!proposal)throw Error('practice_generation_required');
  const extras=diagnosticFirst(proposal?.games[i]?.rounds??[]).slice(0,missing)
   .map((t,n)=>({...t,id:`practice-${hash([g.id,n,t]).slice(0,24)}`}));
  return {...(missing?proposal!.games[i]:g),id:g.id,rounds:[...rounds,...extras].sort((a,b)=>(a.difficulty??0)-(b.difficulty??0))};
 });
 if([...result.homework,...result.games.flatMap(g=>g.rounds)].some(t=>!allowed.has(t.objectiveId)))throw Error('practice_coverage_mismatch');
 for(const id of diagnostic){
  if(!result.homework.some(t=>t.objectiveId===id)){
   const question=proposal?.homework.find(t=>t.objectiveId===id);if(!question)throw Error('practice_diagnostic_unsuitable');
   result.homework.push({...question,id:`coverage-diagnostic-${id}`});
  }
  for(const [i,game] of result.games.entries())if(!game.rounds.some(t=>t.objectiveId===id)){
   const question=proposal?.games[i]?.rounds.find(t=>t.objectiveId===id);if(!question)throw Error('practice_diagnostic_unsuitable');
   game.rounds.push({...question,id:`diagnostic-${hash([game.id,id,question]).slice(0,24)}`});game.rounds.sort((a,b)=>(a.difficulty??0)-(b.difficulty??0));
  }
 }
 const tasks=[...result.homework,...result.games.flatMap(g=>g.rounds)];
 const ordinary=[...parent.homework,...parent.games.flatMap(g=>g.rounds)].filter(t=>diagnostic.has(t.objectiveId));
 const question=(t:typeof tasks[number])=>hash([t.prompt,t.givens,t.model,t.check]);
 for(const id of diagnostic){
  const questions=tasks.filter(t=>t.objectiveId===id);
  if(!questions.length||questions.some(t=>!t.prompt?.trim()||!t.givens?.trim()||t.support!=='guided'||!t.hints?.some(h=>h.trim())||ordinary.some(old=>question(old)===question(t))))throw Error('practice_diagnostic_unsuitable');
 }
 if(result.homework.length>HOMEWORK_MAX_ITEMS||result.games.some(g=>g.rounds.length>GAME_MAX_ROUNDS))throw Error('practice_item_limit');
 // Retained slides and in-class tasks are part of the practice bundle; none may teach or assign an omitted objective.
 if(!scopeMatches(result,allowed))throw Error(proposal?'practice_coverage_mismatch':'practice_generation_required');
 if(practiceBundleProblems(result).length)throw Error('practice_generation_required');
 return result;
}
const running=new Map<string,Promise<CoveragePractice>>();
/** A live preparation renews its lease every minute; a lease left to expire belongs to a crashed process. */
export const PRACTICE_LEASE_MS=5*60_000,PRACTICE_MAX_ATTEMPTS=3;
const leaseUntil=()=>new Date(Date.now()+PRACTICE_LEASE_MS).toISOString();
const STALE=`state='preparing' AND candidate IS NULL AND COALESCE(lease_until,'')<=?`;
/** Claim a release durably. A live lease held elsewhere refuses; an expired one is reclaimed up to the attempt cap. */
function claimPreparation(releaseId:string,bookingId:number,{recovery,tutorRetry}:{
 recovery?:{claimToken:string|null};tutorRetry?:boolean;
}):string{
 const token=randomUUID();
 const outcome=inTransaction(()=>{
  const now=new Date().toISOString();
  if(recovery&&!handle().prepare(`SELECT 1 FROM native_practice_candidates WHERE release_id=? AND claim_token IS ? AND ${STALE}`)
   .get(releaseId,recovery.claimToken,now))return 'practice_lease_lost';
  if(!tutorRetry&&handle().prepare(`UPDATE native_practice_candidates SET state='failed',error='practice_attempts_exhausted',lease_until=NULL,claim_token=NULL
   WHERE release_id=? AND attempts>=? AND ((${STALE}) OR (state='failed' AND candidate IS NULL))`)
   .run(releaseId,PRACTICE_MAX_ATTEMPTS,now).changes)return 'practice_attempts_exhausted';
  const claim=handle().prepare(`INSERT INTO native_practice_candidates(release_id,booking_id,state,lease_until,attempts,claim_token) VALUES (?,?,'preparing',?,1,?)
   ON CONFLICT(release_id) DO UPDATE SET state='preparing',error=NULL,lease_until=excluded.lease_until,claim_token=excluded.claim_token,
    attempts=CASE WHEN ? THEN 1 ELSE attempts+1 END
   WHERE candidate IS NULL AND NOT (state='preparing' AND COALESCE(lease_until,'')>?)`).run(releaseId,bookingId,leaseUntil(),token,Number(!!tutorRetry),now);
  if(claim.changes)return null;
  return handle().prepare("SELECT 1 FROM native_practice_candidates WHERE release_id=? AND state='preparing' AND candidate IS NULL").get(releaseId)?'practice_in_progress':'practice_approval_changed';
 },'immediate');
 if(outcome)throw Error(outcome);
 return token;
}
/** Worker pass after a restart: a stale preparation resumes once through its delivery, which re-derives every input. */
export async function resumeStalePracticePreparations(deliver:(bookingId:number,releaseId:string,recovery:{claimToken:string|null})=>Promise<unknown>,limit=1):Promise<number>{
 const db=handle(),now=new Date().toISOString();
 inTransaction(()=>{
  for(const row of db.prepare(`UPDATE native_practice_candidates SET state='failed',error='practice_attempts_exhausted',lease_until=NULL,claim_token=NULL
   WHERE ${STALE} AND attempts>=? RETURNING release_id,booking_id`).all(now,PRACTICE_MAX_ATTEMPTS))
   db.prepare("UPDATE lesson_deliveries SET status='failed',last_error='practice_attempts_exhausted',updated_at=? WHERE booking_id=? AND release_id=? AND status IN ('pending','failed')").run(now,row.booking_id,row.release_id);
  db.prepare(`UPDATE native_practice_candidates SET state='failed',error='practice_resume_failed',lease_until=NULL,claim_token=NULL
   WHERE ${STALE} AND NOT EXISTS(SELECT 1 FROM lesson_deliveries d WHERE d.booking_id=native_practice_candidates.booking_id
    AND d.release_id=native_practice_candidates.release_id AND d.status IN ('pending','failed'))`).run(now);
 },'immediate');
 const stale=db.prepare(`SELECT p.release_id,p.booking_id,p.claim_token FROM native_practice_candidates p
  JOIN lesson_deliveries d ON d.booking_id=p.booking_id AND d.release_id=p.release_id
  WHERE p.state='preparing' AND p.candidate IS NULL AND COALESCE(p.lease_until,'')<=? AND p.attempts<? AND d.status IN ('pending','failed') ORDER BY p.rowid LIMIT ?`).all(now,PRACTICE_MAX_ATTEMPTS,limit);
 for(const row of stale){
  if(!db.prepare(`SELECT 1 FROM native_practice_candidates WHERE release_id=? AND claim_token IS ? AND ${STALE}`).get(row.release_id,row.claim_token,new Date().toISOString()))continue;
  await deliver(Number(row.booking_id),String(row.release_id),{claimToken:row.claim_token as string|null});
  // A delivery that stopped before claiming leaves the row untouched; close it so it is not retried every cycle.
  db.prepare(`UPDATE native_practice_candidates SET state='failed',error='practice_resume_failed',lease_until=NULL,claim_token=NULL WHERE release_id=? AND claim_token IS ? AND ${STALE}`)
   .run(row.release_id,row.claim_token,new Date().toISOString());
 }
 return stale.length;
}
export function prepareCoveragePractice(input:{bookingId:number;releaseId:string;parent:VisualLesson;covered:string[];diagnosticObjectiveIds?:string[];subject:string;level:string;originalReceipt?:PracticeReceipt;reviewExistingHomework?:boolean;recovery?:{claimToken:string|null};tutorRetry?:boolean;assertCurrent:()=>void},deps:CoveragePracticeDeps={}):Promise<CoveragePractice>{
 const existing=running.get(input.releaseId);if(existing)return existing;
 let claim:string|null=null,lost=false,beat:ReturnType<typeof setInterval>|undefined;
 const liveClaim="release_id=? AND claim_token=? AND state='preparing' AND candidate IS NULL AND lease_until>?";
 const claimArgs=()=>[input.releaseId,claim,new Date().toISOString()] as const;
 const renew=()=>!!handle().prepare(`UPDATE native_practice_candidates SET lease_until=? WHERE ${liveClaim}`).run(leaseUntil(),...claimArgs()).changes;
 const run=(async()=>{
  input.assertCurrent();
  const diagnostic=new Set(input.diagnosticObjectiveIds??[]),covered=new Set(input.covered.filter(id=>!diagnostic.has(id))),allowed=new Set([...covered,...diagnostic]),model=process.env.NATIVE_LESSON_MODEL??'gpt-5.6-terra';
  const policies=practicePolicies(input.bookingId,allowed);
  // The original slides and in-class tasks are reviewer context when both actual practice files are retained.
  const retain=!!input.originalReceipt&&!!input.reviewExistingHomework&&!diagnostic.size&&suitablePractice(input.parent,covered);
  const validBundle=(bundle:VisualLesson)=>((retain&&hash(bundle)===hash(input.parent))||scopeMatches(bundle,allowed))&&!practiceBundleProblems(bundle).length;
  const assertCurrent=()=>{
   input.assertCurrent();
   if(!samePolicies(policies,practicePolicies(input.bookingId,allowed)))throw Error('practice_policy_changed');
   if(claim!==null&&(lost||!renew()))throw Error('practice_lease_lost');
  };
  const cached=coveragePractice(input.releaseId);
  if(cached?.candidate){
   if(cached.state==='approved'||samePolicies(cached.candidate.policies,policies)&&validBundle(cached.candidate.bundle))return cached.candidate;
   clearPrivateCandidate(input.bookingId,input.releaseId,cached.candidate,policies);
  }
  claim=claimPreparation(input.releaseId,input.bookingId,input);
  beat=setInterval(()=>{try{if(!renew())lost=true;}catch{/* The next renewal still has to prove the lease is live. */}},60_000);beat.unref?.();
  const saved=handle().prepare('SELECT preparation FROM native_practice_candidates WHERE release_id=?').get(input.releaseId);
  const prior=saved?.preparation?JSON.parse(String(saved.preparation)):null;
  const context={purpose:'booking' as const,subject:input.subject,level:input.level,durationMin:input.parent.durationMin,
   request:'Prepare replacement practice for the supplied taught objectives and explicitly selected diagnostic objectives only. Retain exact IDs, game kinds and order. Reuse suitable TAUGHT questions only. For EACH diagnostic objective generate NEW short guided readiness questions with givens, helpful hints and prerequisite scaffolding for UNKNOWN readiness; ordinary advanced independent questions are unsuitable even when relabelled diagnostic. Do not require omitted objectives. Diagnostic choice proves neither teaching nor a gap. Fill only missing/inappropriate work.',
   readiness:'Tutor confirmed coverage, not mastery. Other readiness is unassessed.',history:[{kind:'tutor-confirmed-coverage-and-explicit-diagnostic-choice',diagnosticObjectiveIds:input.diagnosticObjectiveIds??[],diagnosticProvenance:'tutor-selected, not taught or confirmed gap',objectives:input.parent.objectives.filter(o=>allowed.has(o.id)),taughtObjectives:input.parent.objectives.filter(o=>covered.has(o.id)),diagnosticObjectives:input.parent.objectives.filter(o=>diagnostic.has(o.id)),
    reuseHomework:input.parent.homework.filter(t=>covered.has(t.objectiveId)),reuseGames:input.parent.games.map(g=>({...g,rounds:g.rounds.filter(t=>covered.has(t.objectiveId))}))}]};
  const contextHash=hash(context);
  const preparation=prior?.bundle&&prior.contextHash===contextHash&&prior.model===model&&samePolicy(prior.policies?.generator,policies.generator)&&
   validBundle(prior.bundle)?prior:null;
  const cachedReview=preparation?.review&&samePolicy(preparation.policies.reviewer,policies.reviewer)
   &&passingReview(preparation.review,preparation.bundle,model,preparation.images,context,policies.reviewer)?preparation.review:null;
  const generation:NonNullable<CoveragePractice['generation']>=preparation?.generation??{kind:'coverage-practice-generation',
   cliVersion:'',
   authoringFingerprint:authoringManifest.fingerprint,rendererHash:rendererManifest.rendererHash};
  const persist=(value:unknown)=>{assertCurrent();if(!handle().prepare(`UPDATE native_practice_candidates SET preparation=? WHERE ${liveClaim}`).run(JSON.stringify(value),...claimArgs()).changes)throw Error('practice_lease_lost');};
  let bundle:VisualLesson;
  if(preparation?.bundle){
   bundle=preparation.bundle;
  }else if(retain&&!practiceBundleProblems(input.parent).length){
   bundle=input.parent;
  }else try{bundle=coveredPracticeBundle(input.parent,covered,undefined,diagnostic);}catch(error){
   if((error as Error).message==='practice_item_limit')throw error;
   if(process.env.NATIVE_LESSON_AUTHORING_ENABLED!=='true'&&!deps.generate)throw Error('authoring_disabled');
   generation.cliVersion=deps.generate?'test-double':execFileSync(engineBin(),['--version'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim().slice(0,120);
   const proposal=await(deps.generate??generateVisualLesson)({context,sourceIds:[],model,rules:policies.generator.rules,
    ruleContext:policies.generator.context,onRunFolder:folder=>{generation.runFolder=folder;}});
   assertCurrent();
   if((generation.runFolder||policies.generator.rules.length)&&!folderMatches(policies.generator,generation.runFolder?.hash,generation.runFolder?.policyIds))throw Error('practice_policy_changed');
   if(proposal.objectives.some(o=>!allowed.has(o.id)))throw Error('practice_coverage_mismatch');
   bundle=coveredPracticeBundle(input.parent,covered,proposal,diagnostic);
  }
  persist({bundle,model,generation,contextHash,policies,...(cachedReview?{review:cachedReview,images:preparation.images}:{})});
  const directory=await mkdtemp(join(tmpdir(),'mea-coverage-practice-'));
  try{
   const render=deps.render??(async(bundle,dir)=>{
    const {exportNativeBundle}=await import('./bundle.ts');const {renderStudentEvidence}=await import('./player-evidence.ts');
    const output=await exportNativeBundle({bundle,activityBaseUrl:new URL(practiceActivityPath(input.bookingId,input.releaseId,hash(bundle)),process.env.SITE_URL).href},{evidenceDirectory:join(dir,'native')});
    return [...output.reviewImages,...await renderStudentEvidence(bundle,join(dir,'student'))];
   });
   const images=cachedReview?preparation.images:await render(bundle,directory);assertCurrent();
   const review=cachedReview??await(deps.review??reviewNativeCandidate)({bundle,model,images,context,rules:policies.reviewer.rules,ruleContext:policies.reviewer.context});assertCurrent();
   const version=hash(bundle);
   if(!passingReview(review,bundle,model,images,context,policies.reviewer))throw Error('native_review_blocked');
   persist({bundle,model,generation,contextHash,policies,review,images:images.map((i:ReviewImage)=>({name:i.name,sha256:i.sha256}))});
   const publish=deps.publish??(async(bundle,key)=>{
    const {publishNativeReviewBundle}=await import('./bundle.ts');const {writeNativeGamesFile}=await import('./register.ts');
    const {learningService}=await import('../learning-google.ts');const {centralDriveApi}=await import('../central-drive/api.ts');
    const access=learningService().syncAccess();const {nativeWorkspace}=await import('../learning-archive.ts');const workspace=nativeWorkspace();if(!workspace)throw Error('workspace_unavailable');
    const api=centralDriveApi({access,checkpoint:{read:()=>null,write:()=>{}}});
   assertCurrent();
   const receipt=await publishNativeReviewBundle({bundle,key,activityBaseUrl:new URL(practiceActivityPath(input.bookingId,input.releaseId,hash(bundle)),process.env.SITE_URL).href},{access,workspace});
   await api.prepare();assertCurrent();const games=await writeNativeGamesFile(api,{gamesId:workspace.gamesId,reviewFolderId:receipt.reviewFolderId},bundle,input.bookingId);return {receipt,games};
   });
   const replaceHomework=diagnostic.size>0||!suitable(input.parent.homework,covered),replaceGames=diagnostic.size>0||!input.parent.games.every(g=>suitable(g.rounds,covered));
   const published:{receipt:PracticeReceipt;games:GamesFileReceipt|null}=!replaceHomework&&!replaceGames&&input.originalReceipt?{receipt:structuredClone(input.originalReceipt),games:null}:await publish(bundle,input.releaseId);assertCurrent();
   // Suitable homework keeps its actual file and tutor history even when games need replacement.
   // Pin the retained Doc to the folder that actually holds it; the replacement folder holds only the new files.
   if(!replaceHomework&&input.originalReceipt)published.receipt={...published.receipt,homework:input.originalReceipt.homework,
    homeworkFolderId:input.originalReceipt.homeworkFolderId??input.originalReceipt.reviewFolderId};
   const homeworkApproval=await(deps.readDoc??readHomeworkApproval)(published.receipt.homework.id);assertCurrent();
   const candidate:CoveragePractice={coverage:{taughtObjectives:input.parent.objectives.filter(o=>covered.has(o.id)),diagnosticObjectives:input.parent.objectives.filter(o=>diagnostic.has(o.id)),provenance:'tutor-confirmed actual coverage; diagnostic choice is unassessed, not taught or confirmed gap'},bundle,version,model,contextHash,rulesHash:hash({base:visualAuthoringRules(context),acceptedFeedback:policies.generator.hash}),generation,policies,review,...published,homeworkApproval,
    replaceHomework:replaceHomework||!!input.reviewExistingHomework,replaceGames,...(retain&&hash(bundle)===hash(input.parent)?{retainedPractice:true}:{}),token:''};
   await reviewPracticeHomework(candidate,policies.homeworkReviewer,assertCurrent,deps);
   candidate.token=hash(candidate);
   assertCurrent();
   const saved=handle().prepare(`UPDATE native_practice_candidates SET state='review',candidate=?,error=NULL,lease_until=NULL,claim_token=NULL WHERE ${liveClaim}`).run(JSON.stringify(candidate),...claimArgs());
   if(!saved.changes)throw Error('practice_lease_lost');
   return candidate;
  }finally{await rm(directory,{recursive:true,force:true});}
 })().catch(e=>{
  // Only the holder of the claim records the failure; a refused claim leaves another process's preparation alone.
  if(claim!==null&&!handle().prepare(`UPDATE native_practice_candidates SET state='failed',error=?,lease_until=NULL,claim_token=NULL WHERE ${liveClaim}`).run(String(e.message).replace(/[^\w.-]/g,'').slice(0,80),...claimArgs()).changes)throw Error('practice_lease_lost');
  throw e;
 });
 running.set(input.releaseId,run);return run.finally(()=>{running.delete(input.releaseId);clearInterval(beat);});
}
async function nativeApi(){
 const {learningService}=await import('../learning-google.ts');const {centralDriveApi}=await import('../central-drive/api.ts');
 return centralDriveApi({access:learningService().syncAccess(),checkpoint:{read:()=>null,write:()=>{}}});
}
function passingReview(review:NativeValidation,bundle:VisualLesson,model:string,images:ReviewImage[],context:unknown,policy:PracticePolicy){
 return (!policy.rules.length&&!review.runFolderHash||folderMatches(policy,review.runFolderHash,review.feedbackPolicyIds))&&review.version===1&&review.status==='pass'&&review.session==='fresh'&&review.provider==='openai'&&review.model===model&&review.contentHash===hash(bundle)&&
  review.rulesHash===createHash('sha256').update(nativeReviewRules()).digest('hex')&&images.length>0&&review.reviewedImages.length===images.length&&images.every(i=>review.reviewedImages.includes(i.name))&&reviewChecks.every(k=>review.checks[k]===true)&&review.findings.every(f=>f.severity==='minor')&&
  review.evidenceHash===hash({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}});
}
/** Read and render the actual Google Doc; the generated bundle is reference only. Never edit it here. */
async function reviewPracticeHomework(c:CoveragePractice,policy:PracticePolicy,assertCurrent:()=>void,deps:CoveragePracticeDeps){
 const directory=await mkdtemp(join(tmpdir(),'mea-practice-doc-'));
 let entry:NonNullable<CoveragePractice['docReviews']>[number]={approval:c.homeworkApproval,review:null};
 try{
  const api=deps.nativeSnapshot&&deps.nativeEvidence?null:await nativeApi();
  const snapshot=await(deps.nativeSnapshot??(id=>readFeedbackSnapshot(api!,id,FEEDBACK_DOC)))(c.homeworkApproval.docId);assertCurrent();
  if(snapshot.fileId!==c.homeworkApproval.docId||snapshot.mimeType!==FEEDBACK_DOC||snapshot.revision!==c.homeworkApproval.revision||snapshot.contentHash!==c.homeworkApproval.contentHash||!snapshot.targets.some(t=>t.kind==='doc'&&t.text.trim()))throw Error('homework_content_changed');
  const images=await(deps.nativeEvidence??((snap,dir)=>feedbackVisualEvidence(api!,snap,dir)))(snapshot,directory);assertCurrent();
  const context={stage:'coverage-practice-native-homework',nativeSnapshot:snapshot,coverage:c.coverage,purpose:'taught-practice-and-explicit-diagnostic',bundleRole:'stale generated reference only; current questions are in nativeSnapshot and actual Doc PDF images',instruction:'Validate every CURRENT native question against taught or explicit diagnostic objectives. Reject any untaught ordinary practice, missing relevant diagnostic questions, or unsuitable independent advanced diagnostic work. Unknown readiness remains unknown. Review actual native images for the entire Doc.'};
  entry={...entry,snapshotHash:hash(snapshot),contextHash:hash(context),images:images.map(({name,sha256})=>({name,sha256}))};
  const review=await(deps.review??reviewNativeCandidate)({bundle:c.bundle,model:c.model,images,context,rules:policy.rules,ruleContext:policy.context});assertCurrent();entry.review=review;
  if(!sameHomeworkApproval(c.homeworkApproval,await(deps.readDoc??readHomeworkApproval)(c.homeworkApproval.docId)))throw Error('homework_content_changed');assertCurrent();
  if(!passingReview(review,c.bundle,c.model,images,context,policy))throw Error('native_review_blocked');
 }catch(e){entry.error=String((e as {kind?:string;message:string}).kind??(e as Error).message).replace(/[^\w.-]/g,'').slice(0,80);}
 finally{c.docReviews=[...(c.docReviews??[]),entry];await rm(directory,{recursive:true,force:true});}
 return !entry.error;
}
/** Reopen an undelivered approval after a tutor edit, retaining every prior review. */
export async function recheckPracticeHomework(releaseId:string,assertCurrent:()=>void,readDoc=readHomeworkApproval,requireHomeworkReview=false){
 const state=coveragePractice(releaseId),c=state?.candidate;
 if(!c||!['approved','review'].includes(state!.state)||(state!.state!=='approved'&&c.coverage))return;
 if(state!.state==='approved'){
  const row=handle().prepare('SELECT booking_id FROM native_practice_candidates WHERE release_id=?').get(releaseId)!;
  const bookingId=Number(row.booking_id);
  if(c.coverage&&!practicePolicyCurrent(bookingId,c)){
   assertCurrent();
   clearPrivateCandidate(bookingId,releaseId,c,practicePolicies(bookingId,policyObjectives(c)),'approved');
   return;
  }
  if((!c.replaceHomework&&!requireHomeworkReview)||homeworkWasPublished(c))return;
 }
 const live=await readDoc(c.homeworkApproval.docId);assertCurrent();
 const last=c.docReviews?.at(-1);
 if(c.coverage&&(!requireHomeworkReview||c.replaceHomework)&&last&&!last.error&&last.review?.status==='pass'&&last.review.rulesHash===createHash('sha256').update(nativeReviewRules()).digest('hex')&&sameHomeworkApproval(last.approval,live)&&sameHomeworkApproval(live,c.homeworkApproval))return;
 const next=structuredClone(c);
 if(requireHomeworkReview)next.replaceHomework=true;
 if(!next.coverage){
  const row=handle().prepare('SELECT booking_id FROM native_practice_candidates WHERE release_id=?').get(releaseId)!;
  const {practiceCoverage,lessonDelivery}=await import('./delivery.ts');
  const bookingId=Number(row.booking_id),taught=practiceCoverage(bookingForReport(bookingId)!).covered,diagnostic=new Set(lessonDelivery(bookingId)?.materials[0]?.diagnosticObjectiveIds??[]);
  const parent=(getNativeLessonJob(bookingId)!.snapshot as any).authored.bundle as VisualLesson;
  next.coverage={taughtObjectives:parent.objectives.filter(o=>taught.has(o.id)&&!diagnostic.has(o.id)),diagnosticObjectives:parent.objectives.filter(o=>diagnostic.has(o.id)),provenance:'current tutor-confirmed coverage; explicit diagnostic choice is unassessed, not taught or confirmed gap'};
 }
 next.token=hash([c,live,'native-edit-after-approval']);
 handle().prepare("UPDATE native_practice_candidates SET state='review',candidate=? WHERE release_id=? AND state=? AND candidate=?").run(JSON.stringify(next),releaseId,state!.state,JSON.stringify(c));
}
export async function approveCoveragePractice(releaseId:string,token:string,assertCurrent:()=>void,readDoc=readHomeworkApproval,homeworkToken?:string,deps:CoveragePracticeDeps={}):Promise<boolean>{
 assertCurrent();
 if(coveragePractice(releaseId)?.candidate&&!coveragePractice(releaseId)!.candidate!.coverage)await recheckPracticeHomework(releaseId,assertCurrent,readDoc);
 const current=coveragePractice(releaseId),c=current?.candidate?structuredClone(current.candidate):null;
 if(!c||current?.state!=='review'||token!==c.token)throw Error('practice_approval_changed');
 const row=handle().prepare('SELECT booking_id FROM native_practice_candidates WHERE release_id=?').get(releaseId)!;
 const bookingId=Number(row.booking_id);
 const ids=policyObjectives(c);
 const policies=practicePolicies(bookingId,ids);
 const retained=c.retainedPractice&&!c.replaceGames&&!c.coverage.diagnosticObjectives.length&&suitablePractice(c.bundle,new Set(ids));
 if(!samePolicies(c.policies,policies)||!retained&&!scopeMatches(c.bundle,new Set(ids))||practiceBundleProblems(c.bundle).length){
  clearPrivateCandidate(bookingId,releaseId,c,policies);
  return false;
 }
 const assertPolicyCurrent=()=>{
  assertCurrent();
  if(!samePolicies(policies,practicePolicies(bookingId,ids)))throw Error('practice_policy_changed');
 };
 const live=await readDoc(c.homeworkApproval.docId);assertPolicyCurrent();
 if(homeworkToken!==undefined && homeworkToken!==live.token)throw Error('homework_content_changed');
 const last=c.docReviews?.at(-1);
 const needsReview=!sameHomeworkApproval(live,c.homeworkApproval)||!last||!!last.error||last.review?.status!=='pass'||last.review.rulesHash!==createHash('sha256').update(nativeReviewRules()).digest('hex')||!sameHomeworkApproval(last.approval,live)||
  ((policies.homeworkReviewer.rules.length>0||!!last.review.runFolderHash)&&!folderMatches(policies.homeworkReviewer,last.review.runFolderHash,last.review.feedbackPolicyIds));
 if(needsReview){
  c.homeworkApproval=live;
  // Invalidate the human token BEFORE awaited review, including quota/error paths.
  c.token=hash([c,live,'independent-review-required']);
  const held=JSON.stringify(c);
  const reserved=handle().prepare("UPDATE native_practice_candidates SET candidate=? WHERE release_id=? AND state='review' AND candidate=?").run(held,releaseId,JSON.stringify(current!.candidate));
  if(!reserved.changes)throw Error('practice_approval_changed');
  await reviewPracticeHomework(c,policies.homeworkReviewer,assertPolicyCurrent,{...deps,readDoc});
  assertPolicyCurrent();
  c.token='';c.token=hash(c);
  handle().prepare("UPDATE native_practice_candidates SET state='review',candidate=? WHERE release_id=? AND state='review' AND candidate=?").run(JSON.stringify(c),releaseId,held);
  return false; // A later human request must approve the NEW reviewed revision.
 }
 const after=await readDoc(c.homeworkApproval.docId);assertPolicyCurrent();
 if(!sameHomeworkApproval(live,after))throw Error('homework_content_changed');
 return inTransaction(()=>{
  assertPolicyCurrent();
  const update=handle().prepare("UPDATE native_practice_candidates SET state='approved',candidate=? WHERE release_id=? AND state='review' AND candidate=?").run(JSON.stringify(c),releaseId,JSON.stringify(current!.candidate));
  if(!update.changes)throw Error('practice_approval_changed');
  return true;
 },'immediate');
}
