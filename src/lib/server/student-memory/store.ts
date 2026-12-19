/**
 * The student learning memory (learning-loops spec, package 7).
 *
 * One item is one statement about one student, tagged with:
 *   tier     — confirmed (tutor fact) · measured (evidence) · family (context) ·
 *              inferred (model hypothesis)
 *   section  — student-visible · tutor-private
 *   source   — what produced it (report id, homework id, intake field, run …)
 *   state    — proposed · confirmed · rejected · retired
 *
 * Trusted items are written only by the source-specific writers in
 * writers.ts (reports, plans, grades, results, intake); this module exports no
 * generic trusted writer. Generation, review and chat may only PROPOSE inferred
 * items: always tutor-private, one row per student and normalized text across
 * every run, and never again once the tutor rejected it. Unknown stays unknown:
 * nothing here invents an item, and an empty memory says so.
 *
 * `compileStudentMemory` is the read API every Codex run uses (package 8). The
 * 'student' audience does not trust the stored section label: it admits only an
 * allowlist of source fields whose text is the canonical rendering of a
 * validated value — today the booking grade and the Bagrut units. Free text (a
 * plan goal, a family's note, a tutor's note, a confirmed hypothesis) is never
 * student-visible automatically; publishing it would need an explicit tutor
 * action, which does not exist yet, so it stays tutor-private.
 */
import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {israelDay} from '../../../../frontend/lib/shared/dates.ts';
import {BOOKING_GRADE_LEVELS,bookingGradeLevel} from '../booking-intake.ts';

export type MemoryTier='confirmed'|'measured'|'family'|'inferred';
export type MemorySection='student-visible'|'tutor-private';
export type MemoryState='proposed'|'confirmed'|'rejected'|'retired';
export type TrustedSource='report'|'plan'|'homework'|'native-result'|'intake'|'tutor';
export type ModelSource='generation'|'review'|'chat';
export type MemorySource=TrustedSource|ModelSource;
export type MemoryAudience='tutor'|'student';

export interface MemoryItem {
 id:number;studentId:number;tier:MemoryTier;section:MemorySection;text:string;
 sourceKind:MemorySource;sourceRef:string;subjectKey:string|null;state:MemoryState;
 createdAt:string;updatedAt:string;decidedAt:string|null;decidedBy:string|null;
}
/**
 * `sources` lists the source of each included item, in `itemIds` order. A
 * reader uses it to drop a fact it would otherwise read twice (a brief
 * observation of the same plan event, a family-report field of the same intake
 * field). Pins made before it existed lack it; readers then dedupe nothing.
 */
export interface CompiledMemory {text:string;hash:string;itemIds:number[];sources?:Array<{kind:MemorySource;ref:string}>}

/** One item's longest text; writers truncate to it. */
export const MEMORY_ITEM_LIMIT=500;
/** The compiled memory's longest text, for either audience. */
export const MEMORY_TEXT_LIMIT=12000;
/** Withdrawn by its own source (e.g. a grade removed) — the only retirement a writer may undo. */
export const SOURCE_WITHDRAWN='source-withdrawn';

const SECTIONS:MemorySection[]=['student-visible','tutor-private'];
const MODEL:ModelSource[]=['generation','review','chat'];

class MemoryError extends Error {}
const fail=(code:string):never=>{throw new MemoryError(code);};
const now=()=>new Date().toISOString();

/** NFKC, lower case, no Hebrew points, punctuation folded to spaces. Dedupe and near-duplicate key. */
export function memoryTextKey(text:string):string {
 return text.normalize('NFKC').toLowerCase().replace(/[֑-ׇ]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
/** Collapses whitespace and bounds length deterministically. */
export function boundMemoryText(text:string,limit=MEMORY_ITEM_LIMIT):string {
 const clean=String(text??'').normalize('NFC').replace(/\s+/g,' ').trim();
 return clean.length<=limit?clean:clean.slice(0,limit-1).trimEnd()+'…';
}

/** Decodes one `student_memory_items` row. */
export function decodeMemoryRow(r:Record<string,unknown>):MemoryItem {
 return {id:Number(r.id),studentId:Number(r.student_id),tier:r.tier as MemoryTier,section:r.section as MemorySection,text:String(r.text),
  sourceKind:r.source_kind as MemorySource,sourceRef:String(r.source_ref),subjectKey:r.subject_key==null?null:String(r.subject_key),
  state:r.state as MemoryState,createdAt:String(r.created_at),updatedAt:String(r.updated_at),
  decidedAt:r.decided_at==null?null:String(r.decided_at),decidedBy:r.decided_by==null?null:String(r.decided_by)};
}
export function getMemoryItem(id:number):MemoryItem|null {
 const r=handle().prepare('SELECT * FROM student_memory_items WHERE id=?').get(id) as Record<string,unknown>|undefined;
 return r?decodeMemoryRow(r):null;
}
/** Every item for one student, oldest first, optionally filtered by state. */
export function listStudentMemory(studentId:number,states?:MemoryState[]):MemoryItem[] {
 const rows=handle().prepare('SELECT * FROM student_memory_items WHERE student_id=? ORDER BY created_at,id').all(studentId) as Record<string,unknown>[];
 return rows.map(decodeMemoryRow).filter(i=>!states||states.includes(i.state));
}

/** One item's text bounded and its dedupe key, or a refusal. */
export function memoryItemText(raw:unknown):{text:string;key:string} {
 const text=boundMemoryText(String(raw??'')),key=memoryTextKey(text);
 if(!text||!key)fail('memory_item');
 return {text,key};
}

/**
 * A model hypothesis about the student. Always tier inferred, state proposed and
 * tutor-private. One row per student and normalized text, whichever run or
 * source restates it: an existing hypothesis is returned unchanged, and null
 * means the tutor already rejected (or retired) the same statement.
 */
export function proposeStudentMemory(input:{studentId:number;sourceKind:ModelSource;sourceRef:string;text:string;subjectKey?:string|null;at?:string}):MemoryItem|null {
 if(!MODEL.includes(input.sourceKind))fail('memory_item');
 if(!Number.isSafeInteger(input.studentId)||input.studentId<1)fail('memory_item');
 if(typeof input.sourceRef!=='string'||!input.sourceRef||input.sourceRef.length>200)fail('memory_item');
 if(input.subjectKey!=null&&(typeof input.subjectKey!=='string'||input.subjectKey.length>200))fail('memory_item');
 const {text,key}=memoryItemText(input.text);
 const prior=handle().prepare(`SELECT * FROM student_memory_items WHERE student_id=? AND tier='inferred' AND text_key=?`).get(input.studentId,key) as Record<string,unknown>|undefined;
 if(prior){const item=decodeMemoryRow(prior);return item.state==='rejected'||item.state==='retired'?null:item;}
 const at=input.at??now();
 const id=handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,subject_key,state,created_at,updated_at)
  VALUES (?,'inferred','tutor-private',?,?,?,?,?,'proposed',?,?)`).run(input.studentId,text,key,input.sourceKind,input.sourceRef,input.subjectKey??null,at,at).lastInsertRowid;
 return getMemoryItem(Number(id));
}

function decide(id:number,from:MemoryState[],to:MemoryState,by:string):MemoryItem {
 if(typeof by!=='string'||!by||by.length>200)fail('memory_item');
 const at=now();
 const r=handle().prepare(`UPDATE student_memory_items SET state=?,decided_at=?,decided_by=?,updated_at=? WHERE id=? AND state IN (${from.map(()=>'?').join(',')})`)
  .run(to,at,by,at,id,...from);
 if(!r.changes)fail('memory_state');
 return getMemoryItem(id)!;
}
export const confirmMemoryItem=(id:number,by:string)=>decide(id,['proposed'],'confirmed',by);
/** Rejects the hypothesis and every other pending hypothesis with the same normalized text for that student. */
export function rejectMemoryItem(id:number,by:string):MemoryItem {
 const item=decide(id,['proposed'],'rejected',by);
 if(item.tier==='inferred')handle().prepare(`UPDATE student_memory_items SET state='rejected',decided_at=?,decided_by=?,updated_at=?
  WHERE student_id=? AND tier='inferred' AND text_key=? AND state='proposed'`).run(item.decidedAt,by,item.decidedAt,item.studentId,memoryTextKey(item.text));
 return item;
}
export const retireMemoryItem=(id:number,by:string)=>decide(id,['proposed','confirmed'],'retired',by);

/* ---- The student audience allowlist ---- */

/** The canonical item text for a booking grade, or null when the value is not one. */
export function intakeGradeText(grade:unknown):string|null {const level=bookingGradeLevel(grade);return level?`כיתה: ${level}`:null;}
/** The canonical item text for Bagrut units (3, 4 or 5), or null. */
export function intakeUnitsText(units:unknown):string|null {return units===3||units===4||units===5?`בגרות במתמטיקה: ${units} יחידות`:null;}
const STUDENT_TEXTS:Record<string,ReadonlySet<string>>={
 'intake:grade':new Set(BOOKING_GRADE_LEVELS.map(g=>intakeGradeText(g)!)),
 'intake:bagrut-units':new Set([3,4,5].map(u=>intakeUnitsText(u)!)),
};

/* ---- Compilation ---- */

export const TIER_LABEL:Record<MemoryTier,string>={confirmed:'אושר על ידי המורה',measured:'נמדד',family:'דיווח המשפחה',inferred:'השערה שאושרה על ידי המורה'};
export const SECTION_LABEL:Record<MemorySection,string>={'student-visible':'גלוי לתלמיד/ה','tutor-private':'פרטי למורה'};
export const SOURCE_LABEL:Record<MemorySource,string>={report:'דיווח שיעור',plan:'תכנית הלמידה',homework:'שיעורי בית','native-result':'משחק תרגול',intake:'שאלון ההרשמה',tutor:'המורה',generation:'הכנת שיעור',review:'בדיקה',chat:'שאלות התלמיד/ה'};
const LEGACY_PROPOSED_HEADING='השערות שטרם אושרו — לא לשימוש כעובדה';
const TIER_ORDER:MemoryTier[]=['confirmed','family','measured','inferred'];
/** Per group, newest first: older detail is what drops first. */
const GROUP_LIMIT=40;

/**
 * Whether the student may read this item. The stored section is necessary but
 * not sufficient: the source field must be on the allowlist and the text must be
 * exactly the canonical rendering of a validated value, so a mislabelled row —
 * or free text stored under an allowlisted field — never reaches the student.
 */
export function studentAudienceItem(item:MemoryItem):boolean {
 return item.state==='confirmed'&&item.section==='student-visible'&&item.tier==='family'&&item.sourceKind==='intake'
  &&(STUDENT_TEXTS[item.sourceRef]?.has(item.text)??false);
}
export interface MemoryGroup {key:string;heading:string;section:MemorySection;tier:MemoryTier;hypotheses:boolean;items:MemoryItem[]}
/** The deterministic grouping both the compiled text and the Doc render from. */
export function memoryGroups(items:MemoryItem[],audience:MemoryAudience):MemoryGroup[] {
 const active=items.filter(i=>audience==='student'?studentAudienceItem(i):i.state==='confirmed'||i.state==='proposed');
 const order=(a:MemoryItem,b:MemoryItem)=>a.createdAt<b.createdAt?1:a.createdAt>b.createdAt?-1:b.id-a.id;
 const groups:MemoryGroup[]=[];
 for(const section of SECTIONS)for(const tier of TIER_ORDER){
  const members=active.filter(i=>i.section===section&&i.tier===tier&&i.state==='confirmed').sort(order);
  if(members.length)groups.push({key:`${section}:${tier}`,heading:`${SECTION_LABEL[section]} · ${TIER_LABEL[tier]}`,section,tier,hypotheses:false,items:members});
 }
 const proposed=active.filter(i=>i.state==='proposed').sort(order);
 if(proposed.length)groups.push({key:'proposed',heading:LEGACY_PROPOSED_HEADING,section:'tutor-private',tier:'inferred',hypotheses:true,items:proposed});
 return groups;
}
export function memoryLine(item:MemoryItem,audience:MemoryAudience):string {
 if(audience==='student')return `- ${item.text}`;
 const tag=item.state==='proposed'?'[השערה, לא אושרה] ':'';
 return `- ${tag}${item.text} (${SOURCE_LABEL[item.sourceKind]} · ${israelDay(item.createdAt)} · #${item.id})`;
}

/**
 * The memory as one bounded text block for a run to read, its sha256 and the
 * items it contains. Same database state, same text, same hash.
 */
export function compileStudentMemory(studentId:number,audience:MemoryAudience, representedPlanEvents:readonly number[]=[]):CompiledMemory {
 if(audience!=='tutor'&&audience!=='student')fail('memory_audience');
 const represented=new Set(representedPlanEvents.map(id=>`plan-event:${id}`));
 const groups=memoryGroups(listStudentMemory(studentId).filter(item=>
  item.tier!=='inferred'&&(item.sourceKind!=='plan'||!represented.has(item.sourceRef))),audience);
 const title=audience==='student'?'# מה ידוע עליי בלמידה':'# זיכרון למידה (למורה ולבודק)';
 const lines:string[]=[title];const itemIds:number[]=[];const sources:NonNullable<CompiledMemory['sources']>=[];let omitted=0;let size=title.length;
 if(!groups.length){
  const text=`${title}\nאין עדיין פריטים מאושרים. אין להניח דבר על התלמיד/ה מעבר למה שנמסר בבקשה.`;
  return {text,hash:sha(text),itemIds,sources};
 }
 const reserve=80;
 for(const group of groups){
  const heading=`## ${audience==='student'?groupHeadingForStudent(group):group.heading}`;
  if(size+heading.length+1>MEMORY_TEXT_LIMIT-reserve){omitted+=group.items.length;continue;}
  lines.push(heading);size+=heading.length+1;
  group.items.forEach((item,index)=>{
   const line=memoryLine(item,audience);
   if(index>=GROUP_LIMIT||size+line.length+1>MEMORY_TEXT_LIMIT-reserve){omitted++;return;}
   lines.push(line);size+=line.length+1;itemIds.push(item.id);sources.push({kind:item.sourceKind,ref:item.sourceRef});
  });
 }
 if(omitted)lines.push(`(${omitted} פריטים ישנים יותר הושמטו מהסיכום)`);
 const text=lines.join('\n');
 return {text,hash:sha(text),itemIds,sources};
}
function groupHeadingForStudent(group:MemoryGroup){return group.tier==='family'?'מה סיפרתם לנו':'מה סיכמנו יחד';}
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');

/** Project pre-MVP tutor pins without rereading live memory or mutating historical receipts. */
export function factualPinnedMemory(memory:CompiledMemory):CompiledMemory {
 // These headings are part of the persisted pre-MVP format.
 const hypothesisHeadings=[
  LEGACY_PROPOSED_HEADING,
  'גלוי לתלמיד/ה · השערה שאושרה על ידי המורה',
  'פרטי למורה · השערה שאושרה על ידי המורה',
 ];
 const excluded=new Set<number>();
 let excluding=false,changed=false;
 const lines=memory.text.split('\n').filter(line=>{
  if(line.startsWith('## ')){
   excluding=hypothesisHeadings.includes(line.slice(3));
   changed||=excluding;
  }
  if(excluding){
   if(/^\(\d+ פריטים ישנים יותר הושמטו מהסיכום\)$/.test(line))return true;
   const id=line.match(/ · #(\d+)\)$/)?.[1];
   if(id)excluded.add(Number(id));
  }
  return !excluding;
 });
 if(!changed)return memory;
 const text=lines.join('\n');
 const keep=(id:number)=>!excluded.has(id);
 return {text,hash:sha(text),itemIds:memory.itemIds.filter(keep),
  sources:memory.sources?.filter((_,index)=>keep(memory.itemIds[index]))};
}
export {MemoryError};
