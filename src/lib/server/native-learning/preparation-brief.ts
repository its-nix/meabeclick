import {answerSelectsSkills,goalSelectsSkill,goalTargetMappings,goalTopics,parseGoal} from './review-alignment.ts';
import {getBookingDiagnosticEvidence} from '../booking-questionnaire.ts';
import {curriculumForLevel,selectPrerequisiteDiagnostics,templateById,parseFoundationRef,isEarlierFoundation,type PrerequisiteDiagnostic} from '../plans/templates.ts';
import {selectOfficialQuestionIds,officialQuestion} from '../lesson/official-questions.ts';
import{handle}from'../db.ts';
import type{LearnerIntake}from'../booking-contracts.ts';
import {SATISFIED,type SkillStatus} from '../../plan-status.ts';
import {effectiveStatusEvents,type EventRow} from '../plans/view.ts';
import {getBookingIntakeSnapshot,getLearnerIntake} from '../booking-intake.ts';
import {withFiledLinks} from '../booking-files/claims.ts';
import {decodeCoverage} from '../reports/coverage.ts';
/** Who stands behind a piece of evidence. Different sources are never merged into one signal. */
export type BriefProvenance='family-request'|'family-intake'|'family-diagnostic'|'plan'|'report'|'homework'|'game'|'tutor';
export interface BriefBookingRequest{text:string;from:'parent'|'student'|'teacher';at:string;scope:'booking'|'latest';source:'family-request'|'tutor'}
export interface BriefPlanGoal{goal:string|null;examDate:string|null;focus:string|null;source:'plan'}
export interface BriefRecommendation{skillId:number;skill:string;status:SkillStatus;source:'plan'}
/** confirmed-gap: the prerequisite needs review. unassessed: nobody has checked it. in-progress: started or guided. */
export interface BriefPrerequisiteBlocker{skillId:number;skill:string;skillStatus:SkillStatus;requiresId:number;requires:string;requiresStatus:SkillStatus;kind:'confirmed-gap'|'unassessed'|'in-progress';source:'plan'}
export interface BriefReport{bookingId:number;lessonAt:string;coverage:Array<{title:string;covered:boolean}>|null;skills:Array<{skill:string;status:SkillStatus;needsPractice:boolean|null}>;source:'report'}
export interface BriefHomework{skillId:number|null;skill:string|null;task:string;grade:'ok'|'partial'|'redo'|null;submitted:boolean;at:string;source:'homework'}
export type BriefQuestionnaire=Omit<NonNullable<ReturnType<typeof getBookingDiagnosticEvidence>>,'context'>&{context:Pick<LearnerIntake,'grade'|'bagrutUnits'|'schoolTopics'|'difficulties'|'goals'|'upcomingExamDate'|'upcomingExamNote'>&{selectedTargets?:Array<{ref:string}>;curriculumDiagnostics?:PrerequisiteDiagnostic[]}};
export interface PreparationBrief {
 version:1;subject:string|null;level:string|null;durationMin:number|null;
 topic:string|null;request?:string;priorKnowledge?:string;readiness:'unknown'|'tutor-reported';missing:string[];
 practice?:Array<{topic:string;gameId:string;roundId:string;outcome:string;attempts:number;at:string;source?:'game'}>;
 previousAssignedSourceIds?:string[];
 observations:Array<{kind:string;topic:string;status:string|null;at:string;eventId?:number}>;
 /** When the evidence below was read; a later claim may reassemble it. */
 assembledAt?:string;
 /** What the family (or tutor) wrote when booking. Never fills the tutor-input `request` field. */
 bookingRequest?:BriefBookingRequest|null;
 planGoal?:BriefPlanGoal|null;
 planTemplateId?:string;
 targetSkillKeys?:string[];
 profileGoals?:{text:string;source:'tutor'}|null;
 recommendations?:BriefRecommendation[];
 prerequisiteBlockers?:BriefPrerequisiteBlocker[];
 reports?:BriefReport[];
 homework?:BriefHomework[];
 familyReported?:(LearnerIntake&{source:'family-intake'})|null;
 questionnaire?:BriefQuestionnaire|null;
 curriculum?:ReturnType<typeof curriculumForLevel>;
 prerequisiteDiagnostics?:PrerequisiteDiagnostic[];
 officialSourceIds?:string[];
 excludedCurriculumRefs?:string[];
}
export interface PreparationBriefReaders{
 /** Optional alternative to the persisted questionnaire. */
 learnerIntake?:(studentId:number)=>LearnerIntake|null;
}
const IN_PROGRESS:SkillStatus[]=['needs_review','guided','started'];
const clip=(value:unknown,max=160)=>String(value).slice(0,max);

function bookingRequestFor(studentId:number,bookingId:number,enrollmentId:number|null,start:string):BriefBookingRequest|null{
 const db=handle();
 const own=db.prepare(`SELECT source,text,at FROM lesson_requests WHERE booking_id=? AND student_id=? ORDER BY id DESC LIMIT 1`).get(bookingId,studentId);
 // Fallback: the latest request not tied to another subject's booking.
 const row=own??db.prepare(`SELECT r.source,r.text,r.at FROM lesson_requests r LEFT JOIN bookings_v2 b ON b.id=r.booking_id AND b.student_id=r.student_id
 WHERE r.student_id=? AND (r.booking_id IS NULL OR (b.status='confirmed' AND b.enrollment_id=? AND julianday(b.start)<julianday(?))) ORDER BY r.id DESC LIMIT 1`).get(studentId,enrollmentId,start);
 if(!row||!String(row.text).trim())return null;
 const from=String(row.source) as BriefBookingRequest['from'];
 return{text:clip(String(row.text).trim(),1500),from,at:String(row.at),scope:own?'booking':'latest',source:from==='teacher'?'tutor':'family-request'};
}

type Node={id:number;key:string;parent_id:number|null;kind:string;title:string;visibility:string};
type ReportSkills=Map<number,Map<number,BriefReport['skills'][number]>>;
function planEvidence(studentId:number,enrollmentId:number){
 const db=handle();
 const plan=db.prepare(`SELECT id,template_id,goal,exam_date,focus FROM plans WHERE enrollment_id=? AND student_id=?`).get(enrollmentId,studentId);
 const reportSkills:ReportSkills=new Map();
 if(!plan)return{plan:null,reportSkills,visibleSkills:new Map<number,string>(),visibleNodes:[] as Node[],hiddenRefs:new Set<string>(),statuses:new Map<number,SkillStatus>(),recommendations:[],prerequisiteBlockers:[],targetSkillKeys:[]};
 const nodes=new Map((db.prepare(`SELECT id,key,parent_id,kind,title,visibility FROM plan_nodes WHERE plan_id=?`).all(plan.id) as unknown as Node[]).map(n=>[Number(n.id),n]));
 // A skill under a hidden branch or topic is out of this student's plan too.
 const visible=(id:number):boolean=>{let n=nodes.get(id);while(n){if(n.visibility==='hidden')return false;n=n.parent_id===null?undefined:nodes.get(Number(n.parent_id));}return true;};
 const visibleSkills=new Map<number,string>();
 for(const n of nodes.values())if(n.kind==='skill'&&visible(Number(n.id)))visibleSkills.set(Number(n.id),clip(n.title));
 const events=db.prepare(`SELECT id,node_id,type,status,corrects,report_id FROM plan_events WHERE plan_id=? AND type='status' AND status IS NOT NULL ORDER BY id`).all(plan.id) as unknown as EventRow[];
 const originals=new Map(events.map(event=>[event.id,event]));
 const statuses=new Map<number,SkillStatus>();
 for(const [nodeId,skill] of visibleSkills){
  // Corrections retain the original event's chronological position and report.
  for(const event of effectiveStatusEvents(events,nodeId)){
   const status=event.status!;
   statuses.set(nodeId,status);
   const reportId=originals.get(event.id)?.report_id;
   if(reportId==null)continue;
   const bySkill=reportSkills.get(reportId)??new Map();
   bySkill.set(nodeId,{skill,status,needsPractice:status==='not_checked'?null:IN_PROGRESS.includes(status)});
   reportSkills.set(reportId,bySkill);
  }
 }
 const statusOf=(id:number):SkillStatus=>statuses.get(id)??'not_checked';
 const requires=new Map<number,number[]>();
 for(const p of db.prepare(`SELECT p.skill_id,p.requires_id FROM plan_prereqs p JOIN plan_nodes n ON n.id=p.skill_id WHERE n.plan_id=?`).all(plan.id))
  requires.set(Number(p.skill_id),[...(requires.get(Number(p.skill_id))??[]),Number(p.requires_id)]);
 const recommendations:BriefRecommendation[]=[],blockers:BriefPrerequisiteBlocker[]=[];
 for(const[skillId,skill]of visibleSkills){
  const own=statusOf(skillId);if(SATISFIED.includes(own))continue;
  const unmet=(requires.get(skillId)??[]).filter(id=>visibleSkills.has(id)&&!SATISFIED.includes(statusOf(id)));
  if(!unmet.length&&IN_PROGRESS.includes(own))recommendations.push({skillId,skill,status:own,source:'plan'});
  for(const requiresId of unmet){
   const requiresStatus=statusOf(requiresId);
   const kind=requiresStatus==='needs_review'?'confirmed-gap':requiresStatus==='not_checked'?'unassessed':'in-progress';
   // An unchecked skill behind an unchecked prerequisite says nothing yet; only confirmed gaps surface there.
   if(own==='not_checked'&&kind!=='confirmed-gap')continue;
   blockers.push({skillId,skill,skillStatus:own,requiresId,requires:visibleSkills.get(requiresId)!,requiresStatus,kind,source:'plan'});
  }
 }
 const rank=(s:SkillStatus)=>IN_PROGRESS.indexOf(s);
 recommendations.sort((a,b)=>rank(a.status)-rank(b.status)||a.skillId-b.skillId);
 const kindRank={'confirmed-gap':0,'unassessed':1,'in-progress':2};
 blockers.sort((a,b)=>kindRank[a.kind]-kindRank[b.kind]||a.skillId-b.skillId||a.requiresId-b.requiresId);
 const hiddenRefs=new Set([...nodes.values()].filter(n=>n.kind==='skill'&&!visible(Number(n.id))).map(n=>parseFoundationRef(n.key)?n.key:`${plan.template_id}:${n.key}`));
 const recommended=recommendations.slice(0,8),prerequisiteBlockers=blockers.slice(0,12);
 const targetIds=[...recommended.map(item=>item.skillId),...prerequisiteBlockers.flatMap(item=>[item.skillId,item.requiresId])];
 const targetSkillKeys=[...new Set(targetIds.map(id=>nodes.get(id)!.key))];
 return{plan,hiddenRefs,visibleSkills,visibleNodes:[...nodes.values()].filter(n=>visibleSkills.has(Number(n.id))),statuses,reportSkills,recommendations:recommended,prerequisiteBlockers,targetSkillKeys};
}

function reportEvidence(studentId:number,enrollmentId:number,start:string,reportSkills:ReportSkills):BriefReport[]{
 const db=handle();
 const reports=db.prepare(`SELECT r.id,r.booking_id,b.start FROM lesson_reports r JOIN bookings_v2 b ON b.id=r.booking_id AND b.student_id=r.student_id
 WHERE r.student_id=? AND b.enrollment_id=? AND b.status='confirmed' AND julianday(b.start)<julianday(?) ORDER BY julianday(b.start) DESC,r.id DESC LIMIT 3`).all(studentId,enrollmentId,start);
 return reports.map(r=>{
  const filing=db.prepare(`SELECT teaching_coverage FROM lesson_report_notes WHERE report_id=? ORDER BY id DESC LIMIT 1`).get(r.id);
  const saved=decodeCoverage(filing?.teaching_coverage);
  const coverage=Array.isArray(saved?.topics)?saved.topics.slice(0,20)
   .filter(t=>typeof t?.title==='string'&&typeof t.covered==='boolean')
   .map(t=>({title:clip(t.title),covered:t.covered})):null;
  const skills=[...(reportSkills.get(Number(r.id))?.values()??[])];
  return{bookingId:Number(r.booking_id),lessonAt:String(r.start),coverage,skills,source:'report' as const};
 });
}

function homeworkEvidence(studentId:number,enrollmentId:number,planId:number|null,visibleSkills:Map<number,string>):BriefHomework[]{
 const rows=handle().prepare(`SELECT h.node_id,h.task,h.grade,COALESCE(h.graded_at,h.submitted_at,h.assigned_at) at FROM homework h
 LEFT JOIN plan_nodes n ON n.id=h.node_id LEFT JOIN plan_nodes branch ON branch.id=n.parent_id LEFT JOIN plan_nodes topic ON topic.id=branch.parent_id
 LEFT JOIN bookings_v2 b ON b.id=h.booking_id AND b.student_id=h.student_id
 WHERE h.student_id=? AND (h.submitted_at IS NOT NULL OR h.graded_at IS NOT NULL)
 AND (h.booking_id IS NULL OR b.enrollment_id=?)
 AND ((n.kind='skill' AND n.plan_id=? AND n.visibility!='hidden' AND branch.visibility!='hidden' AND topic.visibility!='hidden') OR (h.node_id IS NULL AND b.enrollment_id=?))
 ORDER BY at DESC,h.id DESC LIMIT 8`).all(studentId,enrollmentId,planId,enrollmentId);
 return rows.map(h=>({
  skillId:h.node_id===null?null:Number(h.node_id),skill:h.node_id===null?null:visibleSkills.get(Number(h.node_id))!,
  task:clip(h.task),grade:(h.grade??null) as BriefHomework['grade'],submitted:true,at:String(h.at),source:'homework' as const}));
}

function familyReported(studentId:number,bookingId:number,readers:PreparationBriefReaders):PreparationBrief['familyReported']{
 try{
  const snapshot=readers.learnerIntake?null:getBookingIntakeSnapshot(bookingId);
  if(snapshot&&snapshot.studentId!==studentId)return null;
  const intake=readers.learnerIntake?readers.learnerIntake(studentId):snapshot?.intake??getLearnerIntake(studentId);
  // The files a family attached with this booking come from booking_files on every read, never from the links the family can edit.
  if(!intake||intake.studentId!==studentId)return null;
  let seen=intake;try{seen=withFiledLinks(intake,bookingId);}catch{/* Files are an extra; the rest of the family's answers still count. */}
  return{...seen,source:'family-intake'};}
 catch{return null;/* Missing family context must never block preparation. */}
}

/** Keep the completed diagnostic and its provenance with the lesson-relevant context. */
function questionnaireForBooking(studentId:number,bookingId:number):BriefQuestionnaire|null{
 const evidence=getBookingDiagnosticEvidence(bookingId,studentId);
 if(!evidence)return null;
 const {context,answeredAt:_answeredAt,...record}=evidence;
 const text=(key:string)=>typeof context[key]==='string'?clip(context[key],1500):null;
 return{...record,context:{grade:text('grade'),bagrutUnits:[3,4,5].includes(Number(context.bagrutUnits))?Number(context.bagrutUnits) as 3|4|5:null,
  selectedTargets:Array.isArray(context.selectedTargets)?context.selectedTargets.filter(t=>t&&typeof t.ref==='string').map(t=>({ref:t.ref})):[],curriculumDiagnostics:Array.isArray(context.curriculumDiagnostics)?context.curriculumDiagnostics:[],
  schoolTopics:text('schoolTopics'),difficulties:text('difficulties'),goals:text('goals'),upcomingExamDate:text('upcomingExamDate'),upcomingExamNote:text('upcomingExamNote')}};
}

/** The quiz answers narrow a goal that names a whole topic to skills of that topic on the student's own track. */
function quizTargets(brief:PreparationBrief,mapping:ReturnType<typeof curriculumForLevel>[number],grade:string|null,hiddenRefs:Set<string>):string[]{
 const quiz=brief.questionnaire;
 // Only what was asked for this lesson counts; an earlier booking's request or a plan goal is not this booking's goal.
 const goal=quiz&&actionableGoal({...brief,bookingRequest:brief.bookingRequest?.scope==='booking'?brief.bookingRequest:null,planGoal:null,profileGoals:null,recommendations:[]});
 if(!quiz||!goal)return[];
 const topics=goalTopics(goal.text,mapping.templateId);
 const inTopic=new Set(topics.flatMap(t=>t.branches.flatMap(b=>b.skills.map(s=>`${mapping.templateId}:${s.key}`))));
 // This grade and earlier grades of the same track; a later grade's skill is not a target yet.
 // An unknown grade (indexOf -1) gives no earlier grades on purpose: we cannot tell which ones are behind the student.
 const grades=templateById(mapping.templateId)?.grades??[];
 const earlier=grades.slice(0,Math.max(0,grades.indexOf(grade??''))).flatMap(level=>curriculumForLevel({level}).filter(m=>m.templateId===mapping.templateId));
 const eligible=new Set([mapping,...earlier].flatMap(m=>m.skills.map(s=>s.ref)));
 const {questionnaire,answers}=quiz;
 // Of a v3 quiz only the outcome of an approved topic tree that the student played counts. A parent-played quiz, the
 // generic quiz (source 'quiz-generic') and the free-text "anything else?" note stay context and never narrow.
 // v2 answers are the family's diagnostic answers about the student and carry no player, so they count.
 const pointed=questionnaire.version===3?questionnaire.source==='quiz-tree'&&quiz.answeredBy==='student'?quiz.outcome?.lessonFocus??[]:[]
  :topics.flatMap(topic=>questionnaire.questions.flatMap(q=>answerSelectsSkills(typeof answers[q.id]==='string'?answers[q.id]:'',String(q.text??''),topic).map(key=>`${mapping.templateId}:${key}`)));
 return[...new Set(pointed)].filter(ref=>inTopic.has(ref)&&eligible.has(ref)&&!hiddenRefs.has(ref)).slice(0,3);
}

/** Select only current visible targets; qualified refs retain earlier-grade identity. */
function selectedCurriculum(brief:PreparationBrief,plan:ReturnType<typeof planEvidence>|null){
 if(brief.subject!=='מתמטיקה')return{curriculum:[],prerequisiteDiagnostics:[],officialSourceIds:[]};
 const level=brief.level?.split(' · ')[0].trim();
 const grade=level?.startsWith('כיתה ')?level:brief.questionnaire?.context.grade??brief.familyReported?.grade??null;
 const units=brief.level?.match(/([345]) יחידות/u)?.[1]??brief.questionnaire?.context.bagrutUnits?.toString()??brief.familyReported?.bagrutUnits?.toString();
 const requestedExam=(brief.questionnaire?.context.upcomingExamNote??brief.familyReported?.upcomingExamNote)?.match(/\b35\d{3}\b/u)?.[0];
 const mappings=curriculumForLevel({level:grade??null,units,questionnaire:requestedExam});
 const nodes=plan?.visibleNodes??[],hiddenRefs=plan?.hiddenRefs??new Set<string>();
 const recommended=brief.recommendations?.map(r=>r.skillId)??[];
 const targetIds=new Set((recommended.length?recommended:brief.prerequisiteBlockers?.filter(r=>r.skillStatus!=='not_checked').map(r=>r.skillId)??[]).slice(0,3));
 const nodeRef=(n:Node)=>n.key.includes(':')?n.key:`${plan!.plan!.template_id}:${n.key}`;
 // Q1 v2 separates lesson targets from questions about their prerequisites.
 const qTargets=brief.questionnaire?.context.selectedTargets??[];
 const refs=new Set(qTargets.length?qTargets.filter(t=>nodes.some(n=>nodeRef(n)===t.ref)).map(t=>t.ref):nodes.filter(n=>targetIds.has(Number(n.id))).map(nodeRef));
 const statements=[brief.bookingRequest?.text,brief.questionnaire?.context.schoolTopics,brief.questionnaire?.context.goals,brief.familyReported?.schoolTopics,brief.familyReported?.goals,diagnosticAnswerGoal(brief)];
 if(!refs.size&&mappings.length===1){
  for(const mapping of goalTargetMappings(mappings))for(const skill of mapping.skills.filter(s=>!hiddenRefs.has(s.ref))){
   if(statements.some(raw=>goalSelectsSkill(raw,skill)))refs.add(skill.ref);
  }
  if(!refs.size)for(const ref of quizTargets(brief,mappings[0],grade,hiddenRefs))refs.add(ref);
 }
 // Explicit requests can select eligible catalog foundations even without attached plan nodes.
 for(const mapping of goalTargetMappings(mappings)){
  if(!mappings.some(m=>m.templateId===mapping.templateId)&&mapping.skills.some(s=>refs.has(s.ref)))mappings.push(mapping);
 }
 // Recovery is for revision in this track or explicitly qualified earlier foundations.
 for(const ref of refs){
  if(hiddenRefs.has(ref)){refs.delete(ref);continue;}
  if(mappings.some(m=>m.skills.some(s=>s.ref===ref)))continue;
  const parsed=parseFoundationRef(ref),template=parsed?templateById(parsed.templateId):null;
  const sameTrack=template&&(mappings.some(m=>m.templateId===template.id)||units&&template.id===`math-${units}u`);
  const qualified=nodes.some(n=>n.key===ref);
  const foundation=qualified&&template&&mappings.some(m=>{const target=templateById(m.templateId);return target&&isEarlierFoundation(template,target);});
  if(!sameTrack&&!foundation)continue;
  for(const earlier of template?.grades??[]){
   const found=curriculumForLevel({level:earlier}).find(m=>m.templateId===template!.id&&m.skills.some(s=>s.ref===ref));
   if(found){mappings.push(found);break;}
  }
 }
 const selected=mappings.map(mapping=>({...mapping,skills:mapping.skills.filter(skill=>refs.has(skill.ref)&&!hiddenRefs.has(skill.ref)).slice(0,3)})).filter(m=>m.skills.length);
 const statuses:Partial<Record<string,SkillStatus>>={};
 for(const n of nodes){const ref=n.key.includes(':')?n.key:`${plan!.plan!.template_id}:${n.key}`;statuses[ref]=plan!.statuses.get(Number(n.id))??'not_checked';}
 const tracks=[...new Set(selected.map(m=>m.templateId))];
 const prerequisiteDiagnostics=tracks.flatMap(templateId=>selectPrerequisiteDiagnostics({templateId,skillKeys:selected.filter(m=>m.templateId===templateId).flatMap(m=>m.skills.map(s=>s.key)),statuses})).filter(d=>!hiddenRefs.has(d.ref)).slice(0,8);
 const officialSourceIds=[...new Set(selected.flatMap(m=>selectOfficialQuestionIds({programme:m.templateId,level:grade??null,skillKeys:m.skills.filter(s=>s.examScope!=='excluded').map(s=>s.key),format:'visual',previousSourceIds:brief.previousAssignedSourceIds})))];
 // An actual exam question carries its questionnaire's restrictions, never a grade-wide exam claim.
 const scopedEntries=selected.map(m=>{
  const exam=requestedExam??officialSourceIds.map(id=>officialQuestion(id)).find(q=>q?.programme===m.templateId)?.questionnaire??(m.questionnaires.length===1?m.questionnaires[0]:undefined);
  const scoped=exam?curriculumForLevel({level:grade??null,units,questionnaire:exam}).find(c=>c.templateId===m.templateId):null;
  return scoped?.skills.some(s=>m.skills.some(chosen=>chosen.ref===s.ref))?{...scoped,skills:scoped.skills.filter(s=>m.skills.some(chosen=>chosen.ref===s.ref))}:{...m,restrictions:m.questionnaires.flatMap(questionnaire=>curriculumForLevel({level:grade??null,units,questionnaire}).find(c=>c.templateId===m.templateId)?.restrictions??[])};
 });
 // Skills of two grades in one track make one entry: the first (current) grade's, with every selected skill.
 // This holds for every selection source (plan, request, goal or quiz answers), not only for narrowing.
 const curriculum=tracks.map(templateId=>{
  // `tracks` comes from the same entries, so each track has a first one.
  const [first,...rest]=scopedEntries.filter(m=>m.templateId===templateId);
  return rest.reduce((entry,m)=>({...entry,
   questionnaires:[...new Set([...entry.questionnaires,...m.questionnaires])],
   skills:[...entry.skills,...m.skills.filter(s=>!entry.skills.some(own=>own.ref===s.ref))],
   restrictions:[...new Map([...entry.restrictions,...m.restrictions].map(r=>[`${r.questionnaire}:${r.skillKey}`,r])).values()]}),first);
 });
 return{curriculum,prerequisiteDiagnostics,officialSourceIds,excludedCurriculumRefs:[...hiddenRefs]};
}

/** A preparation snapshot is evidence, not a claim that a planned skill was taught. */
export function preparationBriefForBooking(input:{bookingId:number;studentId:number},readers:PreparationBriefReaders={}):PreparationBrief {
 const db=handle();
 const booking=db.prepare(`SELECT b.start,b.duration,e.id enrollment_id,e.subject,e.level FROM bookings_v2 b
 LEFT JOIN enrollments e ON e.id=b.enrollment_id AND e.student_id=b.student_id
 WHERE b.id=? AND b.student_id=?`).get(input.bookingId,input.studentId);
 if(!booking)throw Error('native brief ownership mismatch');
 const enrollmentId=booking.enrollment_id==null?null:Number(booking.enrollment_id);
 const missing:string[]=[];
 if(!booking.enrollment_id)missing.push('enrollment');
 if(!booking.subject)missing.push('subject');if(!booking.level)missing.push('level');
 if(![45,90,135].includes(Number(booking.duration)))missing.push('duration');
 // These mark missing tutor assertions; booking evidence may support diagnostic authoring.
 missing.push('topic','readiness');
 const observations=booking.enrollment_id?db.prepare(`SELECT pe.id,pn.title topic,pe.type,pe.status,pe.at
 FROM plan_events pe JOIN plans p ON p.id=pe.plan_id JOIN plan_nodes pn ON pn.id=pe.node_id AND pn.plan_id=p.id
 WHERE p.enrollment_id=? AND p.student_id=? AND pe.type IN ('status','covered') AND pn.visibility!='hidden'
 AND NOT EXISTS(SELECT 1 FROM plan_nodes branch LEFT JOIN plan_nodes topic ON topic.id=branch.parent_id WHERE branch.id=pn.parent_id AND (branch.visibility='hidden' OR topic.visibility='hidden'))
 AND (pe.type!='covered' OR pe.corrects IS NULL)
 AND NOT EXISTS(SELECT 1 FROM plan_events correction WHERE correction.corrects=pe.id)
 ORDER BY pe.at DESC,pe.id DESC LIMIT 8`).all(booking.enrollment_id,input.studentId).map(row=>({eventId:Number(row.id),kind:String(row.type),topic:String(row.topic).slice(0,160),status:row.status===null?null:String(row.status),at:String(row.at)})):[];
 // Game practice from this enrollment only: a booking in it, or a skill in its plan.
 const practice=enrollmentId===null?[]:db.prepare(`SELECT COALESCE(pn.title,r.game_id) topic,r.game_id,r.round_id,r.outcome,r.attempts,r.at FROM native_results r
 LEFT JOIN plan_nodes pn ON pn.id=r.skill_node_id LEFT JOIN plans p ON p.id=pn.plan_id LEFT JOIN bookings_v2 b ON b.id=r.booking_id AND b.student_id=r.student_id
 LEFT JOIN plan_nodes branch ON branch.id=pn.parent_id LEFT JOIN plan_nodes topic ON topic.id=branch.parent_id
 WHERE r.student_id=? AND (b.enrollment_id=? OR (r.booking_id IS NULL AND pn.id IS NOT NULL))
 AND (pn.id IS NULL OR (p.enrollment_id=? AND p.student_id=r.student_id AND pn.visibility!='hidden' AND branch.visibility!='hidden' AND topic.visibility!='hidden'))
 ORDER BY r.at DESC,r.id DESC LIMIT 4`).all(input.studentId,enrollmentId,enrollmentId).map(r=>({topic:String(r.topic).slice(0,160),gameId:String(r.game_id),roundId:String(r.round_id),outcome:String(r.outcome),attempts:Number(r.attempts),at:String(r.at),source:'game' as const}));
 const previousAssignedSourceIds=new Set<string>();
 if(booking.enrollment_id){
  const materials=db.prepare(`SELECT m.content FROM learning_assignments a JOIN lessons l ON l.slug=a.lesson_slug JOIN lesson_materials m ON m.lesson_slug IN (a.lesson_slug,a.practice_material_slug) WHERE a.student_id=? AND l.subject=? AND a.practice_state='assigned' AND (a.booking_id IS NULL OR EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=a.booking_id AND b.student_id=a.student_id AND b.enrollment_id=? AND b.status='confirmed')) AND m.kind='plan' AND m.published_at IS NOT NULL AND m.version=(SELECT MAX(v.version) FROM lesson_materials v WHERE v.lesson_slug=m.lesson_slug AND v.kind='plan' AND v.published_at IS NOT NULL) ORDER BY m.created_at DESC LIMIT 8`).all(input.studentId,booking.subject,booking.enrollment_id);
  for(const row of materials)try{const p=JSON.parse(String(row.content));for(const id of p.sourceQuestionIds??p.teaching?.sources?.map((s:{questionId:string})=>s.questionId)??[])if(typeof id==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(id))previousAssignedSourceIds.add(id);}catch{/* Historical malformed material is not evidence of source use. */}
 }
 const plan=enrollmentId===null?null:planEvidence(input.studentId,enrollmentId);
 const goals=db.prepare(`SELECT goals FROM students_v2 WHERE id=?`).get(input.studentId)?.goals;
 const brief:PreparationBrief={practice,previousAssignedSourceIds:[...previousAssignedSourceIds].slice(0,20),version:1,subject:booking.subject as string|null,level:booking.level as string|null,durationMin:booking.duration as number|null,topic:null,readiness:'unknown',missing,observations,
  assembledAt:new Date().toISOString(),
  bookingRequest:bookingRequestFor(input.studentId,input.bookingId,enrollmentId,String(booking.start)),
  ...(plan?.plan?{planTemplateId:String(plan.plan.template_id),targetSkillKeys:plan.targetSkillKeys}:{}),
  planGoal:plan?.plan?{goal:plan.plan.goal==null?null:clip(plan.plan.goal,500),examDate:plan.plan.exam_date==null?null:String(plan.plan.exam_date),focus:plan.plan.focus==null?null:clip(plan.plan.focus,500),source:'plan'}:null,
  profileGoals:typeof goals==='string'&&goals.trim()?{text:clip(goals.trim(),500),source:'tutor'}:null,
  recommendations:plan?.recommendations??[],
  prerequisiteBlockers:plan?.prerequisiteBlockers??[],
  reports:enrollmentId===null?[]:reportEvidence(input.studentId,enrollmentId,String(booking.start),plan!.reportSkills),
  homework:enrollmentId===null?[]:homeworkEvidence(input.studentId,enrollmentId,plan?.plan?Number(plan.plan.id):null,plan!.visibleSkills),
  familyReported:familyReported(input.studentId,input.bookingId,readers),
  questionnaire:questionnaireForBooking(input.studentId,input.bookingId)};
 return{...brief,...selectedCurriculum(brief,plan)};
}

/** Only the known fallback topic question has a free-text target contract. */
function diagnosticAnswerGoal(brief:PreparationBrief):string|null{
 const q=brief.questionnaire;
 if(q?.questionnaire.source!=='fallback'||q.questionnaire.version!==2)return null;
 const question=q.questionnaire.questions.find(q=>q.id==='q1');
 if(!question||question.skillId!==null||question.skillRef!=null||!/^איזה (?:נושא|חלק בנושא )/u.test(question.text))return null;
 return q.answers.q1??null;
}

/** Keep source priority, but require a whole verified goal for diagnostic authoring. */
export function actionableGoal(brief:PreparationBrief):{text:string;source:BriefProvenance}|null{
 if(brief.readiness==='tutor-reported'){
  const text=brief.request?.trim();
  return text&&parseGoal(text).status==='verified'?{text,source:'tutor'}:null;
 }
 const diagnostic=brief.questionnaire?.context, family=brief.familyReported;
 const candidates:Array<[string|null|undefined,BriefProvenance]>=[
  [brief.bookingRequest?.text,brief.bookingRequest?.source??'family-request'],
  [diagnostic?.goals,'family-diagnostic'],[diagnostic?.schoolTopics,'family-diagnostic'],
  [diagnosticAnswerGoal(brief),'family-diagnostic'],
  [family?.goals,'family-intake'],[family?.schoolTopics,'family-intake'],
  [brief.planGoal?.goal,'plan'],[brief.planGoal?.focus,'plan'],
  [brief.profileGoals?.text,'tutor'],[brief.recommendations?.[0]?.skill,'plan'],
 ];
 for(const [raw,source] of candidates){
  const text=raw?.trim();
  if(text&&parseGoal(text).status==='verified')return{text,source};
 }
 return null;
}

/** Unknown readiness calls for diagnosis and scaffolding, never invented tutor evidence. */
export function nativeAuthoringContext(brief:PreparationBrief|undefined){
 if(!brief||!brief.subject?.trim()||!brief.level?.trim()||![45,90,135].includes(brief.durationMin??0)
  ||brief.missing.some(key=>!['topic','readiness'].includes(key)))return null;
 const excludedGoal=(text:string)=>brief.excludedCurriculumRefs?.some(ref=>{
  const parsed=parseFoundationRef(ref),template=parsed&&templateById(parsed.templateId);
  const skill=template?.topics.flatMap(t=>t.branches.flatMap(b=>b.skills)).find(s=>s.key===parsed!.skillKey);
  return skill&&goalSelectsSkill(text,{...skill,ref});
 });
 const goal=actionableGoal(brief);
 if(!goal||excludedGoal(goal.text))return null;
 if(brief.readiness==='tutor-reported')return brief.priorKnowledge?.trim()
  ?{request:brief.request!,readiness:brief.priorKnowledge,mode:'tutor-confirmed' as const,requestSource:'tutor' as const}:null;
 return {request:goal.text,readiness:'unknown',mode:'diagnostic-scaffolded' as const,requestSource:goal.source};
}
