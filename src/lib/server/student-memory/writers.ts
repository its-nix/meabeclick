/**
 * Thin, idempotent memory writers, called where the facts already originate.
 * They are the only code that writes trusted (non-inferred) items; the store
 * exports no generic trusted writer.
 *
 * Each writer re-derives its items from the committed source rows, looked up by
 * id, and upserts them keyed on the source. Running one twice changes nothing;
 * running one after the source changed updates or withdraws its item; an item
 * the tutor retired is never brought back.
 *
 * Every writer is deferred and failure-tolerant. Called inside an
 * inTransaction(), it runs only after the outermost COMMIT (and not at all after
 * a rollback), so a memory failure — even a trigger raising ROLLBACK — can never
 * end the caller's transaction or let its later writes autocommit. Its own
 * writes run inside a SAVEPOINT, so a failure part-way rolls back only the
 * memory rows and is logged. The one case it cannot defer is a raw
 * `BEGIN … COMMIT` the caller opened by hand: there, if the memory write ended
 * the caller's transaction, the error propagates immediately.
 */
import {afterCommit,handle} from '../db.ts';
import {israelDay} from '../../../../frontend/lib/shared/dates.ts';
import {STATUS_LABEL,EVIDENCE_LABEL,type SkillStatus,type Evidence} from '../../plan-status.ts';
import {getLearnerIntake} from '../booking-intake.ts';
import {boundMemoryText,decodeMemoryRow,getMemoryItem,intakeGradeText,intakeUnitsText,memoryItemText,SOURCE_WITHDRAWN,
 type MemoryItem,type MemorySection,type MemoryTier,type TrustedSource} from './store.ts';

let depth=0;
function runMemoryWrite(label:string,fn:()=>void):boolean {
 const db=handle();
 const inCaller=db.isTransaction;
 const name=`student_memory_${depth}`;
 let opened=false;
 try{
  db.exec(`SAVEPOINT ${name}`);opened=true;depth++;
  try{fn();}finally{depth--;}
  db.exec(`RELEASE ${name}`);
  return true;
 }catch(err){
  const message=(err as Error)?.message??String(err);
  // A RAISE(ROLLBACK) (or SQLITE_FULL, …) ended the caller's transaction: its
  // remaining writes would autocommit. Never swallow that.
  if(inCaller&&!db.isTransaction)throw new Error(`student-memory ${label} ended the caller's transaction: ${message}`);
  if(opened&&db.isTransaction){
   try{db.exec(`ROLLBACK TO ${name}`);db.exec(`RELEASE ${name}`);}
   catch(cleanup){
    if(inCaller)throw cleanup;
    try{db.exec('ROLLBACK');}catch{/* nothing left open */}
   }
  }
  try{console.error(`[student-memory] ${label} failed:`,message);}catch{/* logging must not throw */}
  return false;
 }
}
/** Runs `fn` after the caller's transaction commits (now, if none), atomically, and logs its failure. */
function safeMemoryWrite(label:string,fn:()=>void):void {
 afterCommit(()=>{runMemoryWrite(label,fn);});
}

/* ---- Trusted source items (private to the writers) ---- */

interface SourceItem {studentId:number;tier:Exclude<MemoryTier,'inferred'>;section:MemorySection;sourceKind:TrustedSource;sourceRef:string;subjectKey:string|null;text:string}
/**
 * A writer's current statement for one source. Keyed on source: re-running is a
 * no-op, a changed source updates the text in place, and an item the source
 * itself withdrew comes back. An item the tutor or a consolidation retired is
 * never revived (null).
 */
function upsertSourceItem(input:SourceItem):MemoryItem|null {
 const {text,key}=memoryItemText(input.text);
 const rows=(handle().prepare('SELECT * FROM student_memory_items WHERE student_id=? AND source_kind=? AND source_ref=? ORDER BY id')
  .all(input.studentId,input.sourceKind,input.sourceRef) as Record<string,unknown>[]).map(decodeMemoryRow);
 const current=rows.find(r=>r.state==='confirmed')??rows.find(r=>r.state==='retired'&&r.decidedBy===SOURCE_WITHDRAWN);
 const at=new Date().toISOString();
 if(!current){
  if(rows.length)return null;
  const id=handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,subject_key,state,created_at,updated_at)
   VALUES (?,?,?,?,?,?,?,?,'confirmed',?,?)`).run(input.studentId,input.tier,input.section,text,key,input.sourceKind,input.sourceRef,input.subjectKey,at,at).lastInsertRowid;
  return getMemoryItem(Number(id));
 }
 if(current.text===text&&current.tier===input.tier&&current.section===input.section&&current.subjectKey===input.subjectKey&&current.state==='confirmed')return current;
 handle().prepare(`UPDATE student_memory_items SET text=?,text_key=?,tier=?,section=?,subject_key=?,state='confirmed',decided_at=NULL,decided_by=NULL,updated_at=? WHERE id=?`)
  .run(text,key,input.tier,input.section,input.subjectKey,at,current.id);
 return getMemoryItem(current.id);
}
/** The source no longer says this (a grade removed, a note cleared). Reversible by the same source. */
function withdrawSourceItem(studentId:number,sourceKind:TrustedSource,sourceRef:string):void {
 const at=new Date().toISOString();
 handle().prepare(`UPDATE student_memory_items SET state='retired',decided_at=?,decided_by=?,updated_at=? WHERE student_id=? AND source_kind=? AND source_ref=? AND state='confirmed'`)
  .run(at,SOURCE_WITHDRAWN,at,studentId,sourceKind,sourceRef);
}

/** The Israel calendar day a person reads; a plain YYYY-MM-DD date is already one. */
const day=(iso:unknown)=>typeof iso!=='string'?'':/^\d{4}-\d{2}-\d{2}$/.test(iso)?iso:israelDay(iso);
const put=(studentId:number,sourceKind:TrustedSource,sourceRef:string,tier:SourceItem['tier'],section:MemorySection,text:string|null,subjectKey:string|null=null)=>{
 if(text&&boundMemoryText(text))upsertSourceItem({studentId,tier,section,sourceKind,sourceRef,subjectKey,text});
 else withdrawSourceItem(studentId,sourceKind,sourceRef);
};
const clean=(value:unknown)=>typeof value==='string'&&value.trim()?boundMemoryText(value,400):null;

/* ---- Plans ---- */

function planGoal(planId:number){
 const plan=handle().prepare('SELECT id,student_id,goal,exam_date,focus FROM plans WHERE id=?').get(planId) as {id:number;student_id:number;goal:string|null;exam_date:string|null;focus:string|null}|undefined;
 if(!plan)return;
 const goal=clean(plan.goal);
 // Tutor free text: tutor-private until an explicit tutor publication exists.
 put(plan.student_id,'plan',`plan:${plan.id}:goal`,'confirmed','tutor-private',goal&&`מטרת הלמידה: ${goal}${plan.exam_date?` · מבחן ב-${day(plan.exam_date)}`:''}`);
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
  // Skill names come from the decisive rounds only: an undecided round is not evidence about its skill.
  const nodeIds=[...new Set(rounds.map(r=>Number(r.skill_node_id)).filter(Number.isSafeInteger))].sort((a,b)=>a-b);
  const titles=nodeIds.length?(handle().prepare(`SELECT title FROM plan_nodes WHERE id IN (${nodeIds.map(()=>'?').join(',')}) ORDER BY id`).all(...nodeIds) as {title:string}[]).map(t=>t.title):[];
  const lesson=handle().prepare('SELECT start FROM bookings_v2 WHERE id=?').get(bookingId) as {start:string}|undefined;
  const what=titles.length?titles.join(', '):`משחק ${gameId}`;
  const text=`${day(lesson?.start)} · תרגול במשחק «${what}»: ${correct} מתוך ${rounds.length} נכונים בלי עזרה${assisted?`, ${assisted} בעזרה`:''}`;
  put(studentId,'native-result',ref,'measured','tutor-private',text);
 });
}

/* ---- Booking intake ---- */

/**
 * What the family told us at booking. Only validated structured facts — a grade
 * from the booking form's vocabulary, Bagrut units 3/4/5 — are student-visible,
 * in their canonical wording. An unrecognised grade and all free text stay
 * tutor-private. Keyed on the
 * student's reusable intake, not on per-lesson snapshots, so a weekly series
 * does not restate the same facts.
 */
export function rememberIntake(studentId:number){
 safeMemoryWrite('booking intake',()=>{
  const intake=getLearnerIntake(studentId);
  if(!intake)return;
  const f=(ref:string,section:MemorySection,text:string|null)=>put(studentId,'intake',`intake:${ref}`,'family',section,text);
  const grade=intakeGradeText(intake.grade),freeGrade=clean(intake.grade);
  if(grade)f('grade','student-visible',grade);
  else f('grade','tutor-private',freeGrade&&`כיתה לפי המשפחה (לא מתוך הרשימה): ${freeGrade}`);
  f('bagrut-units','student-visible',intakeUnitsText(intake.bagrutUnits));
  const goals=clean(intake.goals),topics=clean(intake.schoolTopics),difficulties=clean(intake.difficulties),examNote=clean(intake.upcomingExamNote);
  f('goals','tutor-private',goals&&`מטרות לפי המשפחה: ${goals}`);
  f('school-topics','tutor-private',topics&&`נושאים בבית הספר לפי המשפחה: ${topics}`);
  f('difficulties','tutor-private',difficulties&&`קשיים שהמשפחה תיארה: ${difficulties}`);
  const exam=intake.upcomingExamDate||examNote?`מבחן קרוב לפי המשפחה: ${[intake.upcomingExamDate,examNote].filter(Boolean).join(' · ')}`:null;
  f('exam','tutor-private',exam);
 });
}
