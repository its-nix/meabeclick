/**
 * Thin, idempotent memory writers, called where the facts already originate.
 *
 * Each writer re-derives its items from the committed source rows, looked up by
 * id, and upserts them keyed on the source. Running one twice changes nothing;
 * running one after the source changed updates or withdraws its item; an item
 * the tutor retired is never brought back.
 *
 * Every writer is failure-tolerant: its writes run inside a SAVEPOINT, so a
 * failure part-way rolls back only the memory rows, is logged, and never reaches
 * the primary action (filing a report, grading, booking). Call writers after the
 * primary write has committed.
 */
import {handle} from '../db.ts';
import {israelDay} from '../../dates.ts';
import {STATUS_LABEL,EVIDENCE_LABEL,type SkillStatus,type Evidence} from '../../plan-status.ts';
import {getLearnerIntake} from '../booking-intake.ts';
import {boundMemoryText,upsertSourceItem,withdrawSourceItem,type MemorySection,type MemoryTier,type TrustedSource} from './store.ts';

let depth=0;
/** Runs `fn` atomically and swallows (logs) its failure. Safe inside or outside a transaction. */
export function safeMemoryWrite(label:string,fn:()=>void):boolean {
 const name=`student_memory_${depth}`;
 let opened=false;
 try{
  handle().exec(`SAVEPOINT ${name}`);opened=true;depth++;
  fn();
  depth--;handle().exec(`RELEASE ${name}`);
  return true;
 }catch(err){
  if(opened){
   depth=Math.max(0,depth-1);
   try{handle().exec(`ROLLBACK TO ${name}`);handle().exec(`RELEASE ${name}`);}catch{/* the original error is what matters */}
  }
  try{console.error(`[student-memory] ${label} failed:`,(err as Error)?.message??err);}catch{/* logging must not throw */}
  return false;
 }
}

/** The Israel calendar day a person reads; a plain YYYY-MM-DD date is already one. */
const day=(iso:unknown)=>typeof iso!=='string'?'':/^\d{4}-\d{2}-\d{2}$/.test(iso)?iso:israelDay(iso);
const put=(studentId:number,sourceKind:TrustedSource,sourceRef:string,tier:MemoryTier,section:MemorySection,text:string|null,subjectKey:string|null=null)=>{
 if(text&&boundMemoryText(text))upsertSourceItem({studentId,tier,section,sourceKind,sourceRef,subjectKey,text});
 else withdrawSourceItem(studentId,sourceKind,sourceRef);
};
const clean=(value:unknown)=>typeof value==='string'&&value.trim()?boundMemoryText(value,400):null;

/* ---- Plans ---- */

function planGoal(planId:number){
 const plan=handle().prepare('SELECT id,student_id,goal,exam_date,focus FROM plans WHERE id=?').get(planId) as {id:number;student_id:number;goal:string|null;exam_date:string|null;focus:string|null}|undefined;
 if(!plan)return;
 const goal=clean(plan.goal);
 // The tutor's stated goal is what the student is working towards: student-visible.
 put(plan.student_id,'plan',`plan:${plan.id}:goal`,'confirmed','student-visible',goal&&`מטרת הלמידה: ${goal}${plan.exam_date?` · מבחן ב-${day(plan.exam_date)}`:''}`);
 const focus=clean(plan.focus);
 put(plan.student_id,'plan',`plan:${plan.id}:focus`,'confirmed','tutor-private',focus&&`מיקוד נוכחי בתכנית: ${focus}`);
}
function planEvent(eventId:number){
 const e=handle().prepare(`SELECT pe.id,pe.plan_id,pe.node_id,pe.type,pe.status,pe.note,pe.evidence,pe.source,pe.corrects,pe.at,p.student_id,n.title
  FROM plan_events pe JOIN plans p ON p.id=pe.plan_id LEFT JOIN plan_nodes n ON n.id=pe.node_id WHERE pe.id=?`).get(eventId) as
  {id:number;plan_id:number;node_id:number|null;type:string;status:SkillStatus|null;note:string|null;evidence:Evidence|null;source:string;corrects:number|null;at:string;student_id:number;title:string|null}|undefined;
 if(!e)return;
 if(e.type==='goal'){planGoal(e.plan_id);return;}
 if(e.type!=='status'||!e.status||e.node_id===null)return;
 if(e.corrects!==null)withdrawSourceItem(e.student_id,'plan',`plan-event:${e.corrects}`);
 const corrected=handle().prepare('SELECT 1 FROM plan_events WHERE corrects=? LIMIT 1').get(e.id);
 if(corrected){withdrawSourceItem(e.student_id,'plan',`plan-event:${e.id}`);return;}
 // A report's status carries the report note, which has its own item.
 const note=e.source==='teacher'?clean(e.note):null;
 const evidence=e.evidence?` (${EVIDENCE_LABEL[e.evidence]})`:'';
 const text=`${day(e.at)} · ${e.title??'מיומנות'}: ${STATUS_LABEL[e.status]}${evidence}${note?` — ${note}`:''}`;
 put(e.student_id,'plan',`plan-event:${e.id}`,'confirmed','tutor-private',text,`skill:${e.node_id}`);
}
/** A status, correction or goal change in a learning plan. */
export function rememberPlanEvent(eventId:number){safeMemoryWrite('plan event',()=>planEvent(eventId));}

/* ---- Reports ---- */

/** The tutor's lesson report: note, coverage and statuses — all tutor-private. Reports carry no family-safe field. */
export function rememberReport(reportId:number){
 safeMemoryWrite('lesson report',()=>{
  const r=handle().prepare(`SELECT r.id,r.student_id,r.enrollment_id,r.note,b.start FROM lesson_reports r JOIN bookings_v2 b ON b.id=r.booking_id WHERE r.id=?`).get(reportId) as
   {id:number;student_id:number;enrollment_id:number|null;note:string|null;start:string}|undefined;
  if(!r)return;
  const when=day(r.start),note=clean(r.note);
  put(r.student_id,'report',`report:${r.id}:note`,'confirmed','tutor-private',note&&`הערת המורה משיעור ${when}: ${note}`);
  const plan=r.enrollment_id===null?undefined:handle().prepare('SELECT id FROM plans WHERE enrollment_id=? AND student_id=?').get(r.enrollment_id,r.student_id) as {id:number}|undefined;
  const covered=plan?(handle().prepare(`SELECT n.title FROM plan_events pe JOIN plan_nodes n ON n.id=pe.node_id
    WHERE pe.plan_id=? AND pe.report_id=? AND pe.type='covered' AND pe.corrects IS NULL
      AND NOT EXISTS (SELECT 1 FROM plan_events c WHERE c.corrects=pe.id) ORDER BY n.position,n.id`).all(plan.id,r.id) as {title:string}[]).map(x=>x.title):[];
  put(r.student_id,'report',`report:${r.id}:coverage`,'confirmed','tutor-private',covered.length?`נלמד בשיעור ${when}: ${covered.join(', ')}`:null);
  for(const {id} of handle().prepare(`SELECT id FROM plan_events WHERE report_id=? AND type='status' ORDER BY id`).all(r.id) as {id:number}[])planEvent(id);
  if(plan)planGoal(plan.id);
 });
}

/* ---- Homework ---- */

const GRADE_TEXT:Record<string,string>={ok:'יפה מאוד',partial:'חלקית',redo:'לחזור על זה'};
/** A graded (or un-graded) homework task. Measured, tutor-private; the answer key is never read. */
export function rememberHomework(homeworkId:number){
 safeMemoryWrite('homework grade',()=>{
  const h=handle().prepare(`SELECT h.id,h.student_id,h.task,h.grade,h.graded_at,h.graded_by,n.title FROM homework h LEFT JOIN plan_nodes n ON n.id=h.node_id WHERE h.id=?`).get(homeworkId) as
   {id:number;student_id:number;task:string;grade:string|null;graded_at:string|null;graded_by:string|null;title:string|null}|undefined;
  if(!h){
   // Deleted task: its grade no longer stands, whoever it belonged to.
   const owner=handle().prepare(`SELECT DISTINCT student_id FROM student_memory_items WHERE source_kind='homework' AND source_ref=?`).all(`homework:${homeworkId}`) as {student_id:number}[];
   for(const o of owner)withdrawSourceItem(o.student_id,'homework',`homework:${homeworkId}`);
   return;
  }
  const grade=h.grade?GRADE_TEXT[h.grade]:undefined;
  const text=grade?`${day(h.graded_at)} · שיעורי בית «${boundMemoryText(h.task,120)}»${h.title?` (${h.title})`:''}: ${grade}${h.graded_by==='auto'?' (בדיקה אוטומטית)':''}`:null;
  put(h.student_id,'homework',`homework:${h.id}`,'measured','tutor-private',text);
 });
}

/* ---- Native game results ---- */

/** One game in one lesson: decisive rounds only (first decided result per round; awaiting-review is not evidence). */
export function rememberNativeGame(studentId:number,bookingId:number|null,gameId:string){
 safeMemoryWrite('native result',()=>{
  if(bookingId===null)return;
  const rows=handle().prepare(`SELECT id,round_id,skill_node_id,outcome,at FROM native_results WHERE student_id=? AND booking_id=? AND game_id=? ORDER BY id`)
   .all(studentId,bookingId,gameId) as {id:number;round_id:string;skill_node_id:string|null;outcome:string;at:string}[];
  const decisive=new Map<string,typeof rows[number]>();
  for(const r of rows){
   if(r.outcome==='awaiting-review')continue;
   const cur=decisive.get(r.round_id);
   if(!cur||cur.outcome==='incorrect')decisive.set(r.round_id,r);
  }
  const ref=`native-result:${bookingId}:${gameId}`;
  if(!decisive.size){withdrawSourceItem(studentId,'native-result',ref);return;}
  const rounds=[...decisive.values()];
  const correct=rounds.filter(r=>r.outcome==='correct').length,assisted=rounds.filter(r=>r.outcome==='assisted').length;
  const nodeIds=[...new Set(rows.map(r=>Number(r.skill_node_id)).filter(Number.isSafeInteger))].sort((a,b)=>a-b);
  const titles=nodeIds.length?(handle().prepare(`SELECT title FROM plan_nodes WHERE id IN (${nodeIds.map(()=>'?').join(',')}) ORDER BY id`).all(...nodeIds) as {title:string}[]).map(t=>t.title):[];
  const lesson=handle().prepare('SELECT start FROM bookings_v2 WHERE id=?').get(bookingId) as {start:string}|undefined;
  const what=titles.length?titles.join(', '):`משחק ${gameId}`;
  const text=`${day(lesson?.start)} · תרגול במשחק «${what}»: ${correct} מתוך ${rounds.length} נכונים בלי עזרה${assisted?`, ${assisted} בעזרה`:''}`;
  put(studentId,'native-result',ref,'measured','tutor-private',text);
 });
}

/* ---- Booking intake ---- */

/**
 * What the family told us at booking. Structured facts (grade, Bagrut units) are
 * student-visible; the family's free text stays tutor-private. Keyed on the
 * student's reusable intake, not on per-lesson snapshots, so a weekly series
 * does not restate the same facts.
 */
export function rememberIntake(studentId:number){
 safeMemoryWrite('booking intake',()=>{
  const intake=getLearnerIntake(studentId);
  if(!intake)return;
  const f=(ref:string,section:MemorySection,text:string|null)=>put(studentId,'intake',`intake:${ref}`,'family',section,text);
  const grade=clean(intake.grade);
  f('grade','student-visible',grade&&`כיתה: ${grade}`);
  f('bagrut-units','student-visible',intake.bagrutUnits?`בגרות במתמטיקה: ${intake.bagrutUnits} יחידות`:null);
  const goals=clean(intake.goals),topics=clean(intake.schoolTopics),difficulties=clean(intake.difficulties),examNote=clean(intake.upcomingExamNote);
  f('goals','tutor-private',goals&&`מטרות לפי המשפחה: ${goals}`);
  f('school-topics','tutor-private',topics&&`נושאים בבית הספר לפי המשפחה: ${topics}`);
  f('difficulties','tutor-private',difficulties&&`קשיים שהמשפחה תיארה: ${difficulties}`);
  const exam=intake.upcomingExamDate||examNote?`מבחן קרוב לפי המשפחה: ${[intake.upcomingExamDate,examNote].filter(Boolean).join(' · ')}`:null;
  f('exam','tutor-private',exam);
 });
}
