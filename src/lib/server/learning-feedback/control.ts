/** Read-only views of rules and lesson reviews for the teaching Sheet and guidelines Doc. */
import {handle} from '../db.ts';
import {templateById} from '../plans/templates.ts';
import {bookingRuleContext} from '../native-learning/rule-context.ts';
import {checkedPolicyScope,feedbackPolicyHash,feedbackRules,selectRunRules,type FeedbackRule,type PolicyScope,type RunRuleContext} from './rules.ts';
import {listFeedbackComments} from './store.ts';
import {artifactLabels,parseGuideFileId,targetLabels,trackTitle} from './guidelines.ts';
import type {QualitySheetRow,RuleSheetRow} from './google.ts';

const levelLabels:Record<PolicyScope['level'],string>={5:'5 · כל ההוראה',4:'4 · מקצוע',3:'3 · מסלול',2:'2 · נושא'};

/** A scope key as the tutor reads it: track, then the topic path below it. */
export function scopeTitle(scopeKey:string):string {
 const at=scopeKey.indexOf(':'),template=templateById(at<0?scopeKey:scopeKey.slice(0,at));
 if(!template)return scopeKey;
 const track=trackTitle(template);
 if(at<0)return track;
 const key=scopeKey.slice(at+1);
 for(const topic of template.topics){
  if(topic.key===key)return `${track} · ${topic.title}`;
  for(const branch of topic.branches){
   if(branch.key===key)return `${track} · ${topic.title} · ${branch.title}`;
   const skill=branch.skills.find(s=>s.key===key);if(skill)return `${track} · ${topic.title} · ${branch.title} · ${skill.title}`;
  }
 }
 return scopeKey;
}

interface Suggestion {runId:number;fileId:string;state:string;attempts:number;guidance:string;scope:PolicyScope;approvable:boolean;comments:string[];latest:boolean;cancelled:boolean}
const same=(guidance:string,s:PolicyScope)=>JSON.stringify([guidance,s.level,s.scopeKey,s.target,s.artifactType]);
/** Lean projection: native snapshots stored with proposals are never loaded. */
function suggestions():Suggestion[]{
 return handle().prepare(`SELECT r.id,r.file_id,r.state,r.attempts,r.comments,
   json_extract(r.proposal,'$.policySuggestion') AS guidance,json_extract(r.proposal,'$.level') AS level,
   json_extract(r.proposal,'$.scopeKey') AS scopeKey,json_extract(r.proposal,'$.target') AS target,
   json_extract(r.proposal,'$.artifactType') AS artifactType,a.state AS artifactState,
   r.id=(SELECT max(n.id) FROM learning_feedback_runs n WHERE n.file_id=r.file_id) AS latest
  FROM learning_feedback_runs r JOIN learning_feedback_artifacts a ON a.file_id=r.file_id
  WHERE json_extract(r.proposal,'$.policySuggestion') IS NOT NULL OR r.id IN (SELECT run_id FROM learning_feedback_policies)
  ORDER BY r.id`).all().map(row=>{
  const input={level:row.level??undefined,scopeKey:row.scopeKey??undefined,target:row.target??undefined,artifactType:row.artifactType??undefined};
  const checked=checkedPolicyScope(input);
  // A renamed curriculum key no longer validates; the stored values are still what the owner sees.
  const level=(input.level??4) as PolicyScope['level'];
  const scope=checked??{level,scopeKey:(input.scopeKey??(level===4?'math':null)) as string|null,target:(input.target??'generator') as PolicyScope['target'],artifactType:(input.artifactType??'any') as PolicyScope['artifactType']};
  const comments=(JSON.parse(String(row.comments)) as Array<{id:string;deleted?:boolean}>).filter(c=>!c.deleted).map(c=>`${row.file_id}:${c.id}`);
  return {runId:Number(row.id),fileId:String(row.file_id),state:String(row.state),attempts:Number(row.attempts),guidance:String(row.guidance??''),scope,approvable:Boolean(checked),comments,latest:Boolean(row.latest),cancelled:row.artifactState==='cancelled'};
 });
}

/**
 * One row per rule, keyed by the run that suggested it, so a row follows the rule from
 * proposal to approval and revocation. Only commands the existing owner path accepts are offered.
 */
export function ruleBoard(currentSources:ReadonlySet<string>):RuleSheetRow[]{
 const all=suggestions(),policies=new Map(feedbackRules().map(rule=>[rule.runId,rule]));
 const evidence=new Map<string,Set<string>>();
 for(const s of all){const key=same(s.guidance,s.scope);const set=evidence.get(key)??new Set<string>();for(const c of s.comments)set.add(c);evidence.set(key,set);}
 const requests=new Map<number,string>();
 for(const row of handle().prepare("SELECT DISTINCT file_id FROM learning_feedback_comments").all()){
  const guide=parseGuideFileId(String(row.file_id));if(!guide)continue;
  const open=listFeedbackComments(String(row.file_id)).filter(c=>!c.deleted&&!c.resolved);
  if(open.length)requests.set(guide.ruleId,open.map(c=>c.content.replace(/\s+/g,' ').trim()).join(' | ').slice(0,300));
 }
 return all.flatMap((s):RuleSheetRow[]=>{
  const policy=policies.get(s.runId);
  const proposed=!policy&&s.latest&&!s.cancelled&&['awaiting-review','applying','accepted'].includes(s.state);
  if(!policy&&!proposed)return [];
  const scope:PolicyScope=policy??s.scope,guidance=policy?.guidance??s.guidance,token=`${s.runId}.${s.attempts}`;
  const replaces=parseGuideFileId(s.fileId)?.ruleId;
  let status:string,command:RuleSheetRow['command'];
  if(policy?.revokedAt)status='בוטל';
  else if(policy){const request=requests.get(policy.id);status=request?`פעיל · הערה במדריך: ${request}`:'פעיל';command={command:'revoke-policy',token};}
  else{
   const available=currentSources.has(s.fileId);
   status=!s.approvable?'התחולה אינה קיימת בתוכנית הלימודים, לא ניתן לאשר':s.state!=='accepted'?'ממתין לאישור ההצעה בלשונית Learning Reviews':available?'ממתין לאישור כלל':'המקור אינו זמין כעת לאישור';
   if(replaces)status+=` · מחליף את כלל #${replaces}`;
   if(s.approvable&&s.state==='accepted'&&available)command={command:'accept-policy',token};
  }
  return [{runId:s.runId,sourceFileId:s.fileId,text:policy?`[כלל #${policy.id}] ${guidance}`:guidance,
   level:levelLabels[scope.level],scope:scope.scopeKey??'כל ההוראה',target:targetLabels[scope.target],artifactType:artifactLabels[scope.artifactType],
   evidence:evidence.get(same(s.guidance,s.scope))?.size??0,
   // Filled by the replay check; nothing is claimed before it has run.
   replay:'לא הורץ',status,command}];
 });
}

interface Tally {reviewed:number;passed:number;findings:number}
const roles=['generator','reviewer'] as const;
function ruleSet(scope:string,active:FeedbackRule[]):string {
 const at=scope.indexOf(':'),templateId=at<0?scope:scope.slice(0,at);
 const context:Omit<RunRuleContext,'role'>={subject:templateId.startsWith('math-')?'math':'',templateId,skillKeys:at<0?[]:[scope],artifactTypes:['slides','homework','game']};
 const selected=new Map(roles.flatMap(role=>selectRunRules({...context,role},active)).map(rule=>[rule.id,rule]));
 return `${selected.size} כללים · ${feedbackPolicyHash([...selected.values()]).slice(0,12)}`;
}
const UNKNOWN='';
/** Counts only stored independent reviews. A topic without one has no rate and no finding count. */
export function topicQuality():QualitySheetRow[]{
 const topics=new Map<string,Tally>(),topic=(key:string)=>{let t=topics.get(key);if(!t)topics.set(key,t={reviewed:0,passed:0,findings:0});return t;};
 const active=feedbackRules(true);
 for(const rule of active)if(rule.level<=3&&rule.scopeKey)topic(rule.scopeKey);
 const rows=handle().prepare(`SELECT json_extract(snapshot,'$.brief') AS brief,
   COALESCE(json_extract(snapshot,'$.reviewerPolicy.context'),json_extract(snapshot,'$.authoringPolicy.context')) AS context,
   json_extract(snapshot,'$.validation.status') AS status,json_extract(snapshot,'$.validation.contentHash') AS hash,
   json_array_length(snapshot,'$.validation.findings') AS findings,
   json_extract(snapshot,'$.reviewParentValidation.status') AS firstStatus,json_extract(snapshot,'$.reviewParentValidation.contentHash') AS firstHash,
   json_array_length(snapshot,'$.reviewParentValidation.findings') AS firstFindings FROM native_lesson_jobs ORDER BY id`).all();
 for(const row of rows){
  const context:Pick<RunRuleContext,'templateId'|'skillKeys'>=row.context?JSON.parse(String(row.context)):bookingRuleContext(row.brief?JSON.parse(String(row.brief)):undefined,'reviewer');
  const keys=context.skillKeys.length?context.skillKeys.map(key=>key.includes(':')?key:`${context.templateId}:${key}`):[context.templateId??UNKNOWN];
  const first=row.firstStatus??row.status;
  const findings=Number(row.firstFindings??0)+(row.hash!==row.firstHash?Number(row.findings??0):0);
  for(const key of new Set(keys)){const t=topic(key);if(!first)continue;t.reviewed++;if(first==='pass')t.passed++;t.findings+=findings;}
 }
 return [...topics].sort(([a],[b])=>a.localeCompare(b)).map(([scope,t])=>({
  scope:scope||'—',title:scope?scopeTitle(scope):'ללא נושא מזוהה',reviewed:t.reviewed,
  firstPass:t.reviewed?{passed:t.passed,of:t.reviewed}:null,findings:t.reviewed?t.findings:null,
  ruleSet:scope?ruleSet(scope,active):null,
 }));
}
