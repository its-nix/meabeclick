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
 * Trusted writers (reports, plans, grades, results, intake) create confirmed
 * items. Generation, review and chat may only PROPOSE inferred items, which stay
 * hypotheses until the tutor confirms them. Unknown stays unknown: nothing here
 * invents an item, and an empty memory says so.
 *
 * `compileStudentMemory` is the read API every Codex run uses (package 8). The
 * 'student' audience gets confirmed, student-visible, non-measured items only —
 * never tutor-private notes, assessments, evidence or unconfirmed hypotheses.
 */
import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {israelDay} from '../../dates.ts';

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
export interface CompiledMemory {text:string;hash:string;itemIds:number[]}

/** One item's longest text; writers truncate to it. */
export const MEMORY_ITEM_LIMIT=500;
/** The compiled memory's longest text, for either audience. */
export const MEMORY_TEXT_LIMIT=12000;
/** Withdrawn by its own source (e.g. a grade removed) — the only retirement a writer may undo. */
export const SOURCE_WITHDRAWN='source-withdrawn';

const TIERS:MemoryTier[]=['confirmed','measured','family','inferred'];
const SECTIONS:MemorySection[]=['student-visible','tutor-private'];
const TRUSTED:TrustedSource[]=['report','plan','homework','native-result','intake','tutor'];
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

function decode(r:Record<string,unknown>):MemoryItem {
 return {id:Number(r.id),studentId:Number(r.student_id),tier:r.tier as MemoryTier,section:r.section as MemorySection,text:String(r.text),
  sourceKind:r.source_kind as MemorySource,sourceRef:String(r.source_ref),subjectKey:r.subject_key==null?null:String(r.subject_key),
  state:r.state as MemoryState,createdAt:String(r.created_at),updatedAt:String(r.updated_at),
  decidedAt:r.decided_at==null?null:String(r.decided_at),decidedBy:r.decided_by==null?null:String(r.decided_by)};
}
export function getMemoryItem(id:number):MemoryItem|null {
 const r=handle().prepare('SELECT * FROM student_memory_items WHERE id=?').get(id) as Record<string,unknown>|undefined;
 return r?decode(r):null;
}
/** Every item for one student, oldest first, optionally filtered by state. */
export function listStudentMemory(studentId:number,states?:MemoryState[]):MemoryItem[] {
 const rows=handle().prepare('SELECT * FROM student_memory_items WHERE student_id=? ORDER BY created_at,id').all(studentId) as Record<string,unknown>[];
 return rows.map(decode).filter(i=>!states||states.includes(i.state));
}

interface NewItem {studentId:number;tier:MemoryTier;section:MemorySection;text:string;sourceKind:MemorySource;sourceRef:string;subjectKey?:string|null;at?:string}
function validate(input:NewItem){
 if(!Number.isSafeInteger(input.studentId)||input.studentId<1)fail('memory_item');
 if(!TIERS.includes(input.tier)||!SECTIONS.includes(input.section))fail('memory_item');
 if(input.tier==='measured'&&input.section==='student-visible')fail('memory_item');
 if(typeof input.sourceRef!=='string'||!input.sourceRef||input.sourceRef.length>200)fail('memory_item');
 if(input.subjectKey!=null&&(typeof input.subjectKey!=='string'||input.subjectKey.length>200))fail('memory_item');
 const text=boundMemoryText(input.text),key=memoryTextKey(text);
 if(!text||!key)fail('memory_item');
 return {text,key};
}
function existing(studentId:number,tier:MemoryTier,key:string,sourceKind:MemorySource,sourceRef:string){
 const r=handle().prepare('SELECT * FROM student_memory_items WHERE student_id=? AND tier=? AND text_key=? AND source_kind=? AND source_ref=?')
  .get(studentId,tier,key,sourceKind,sourceRef) as Record<string,unknown>|undefined;
 return r?decode(r):null;
}
function insert(input:NewItem,text:string,key:string,state:MemoryState):MemoryItem {
 const at=input.at??now();
 const id=handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,subject_key,state,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(input.studentId,input.tier,input.section,text,key,input.sourceKind,input.sourceRef,input.subjectKey??null,state,at,at).lastInsertRowid;
 return getMemoryItem(Number(id))!;
}

/** A trusted, already-confirmed fact. Same student+tier+normalized text+source returns the existing item. */
export function addMemoryItem(input:NewItem&{sourceKind:TrustedSource}):MemoryItem {
 if(input.tier==='inferred'||!TRUSTED.includes(input.sourceKind))fail('memory_item');
 const {text,key}=validate(input);
 return existing(input.studentId,input.tier,key,input.sourceKind,input.sourceRef)??insert(input,text,key,'confirmed');
}

/**
 * A model hypothesis about the student. Always tier inferred, state proposed,
 * tutor-private unless the caller says otherwise. Returns null when the tutor
 * already rejected the same statement — a rejected hypothesis is not re-proposed.
 */
export function proposeStudentMemory(input:{studentId:number;sourceKind:ModelSource;sourceRef:string;text:string;section?:MemorySection;subjectKey?:string|null;at?:string}):MemoryItem|null {
 if(!MODEL.includes(input.sourceKind))fail('memory_item');
 const item:NewItem={...input,tier:'inferred',section:input.section??'tutor-private'};
 const {text,key}=validate(item);
 const rejected=handle().prepare(`SELECT 1 FROM student_memory_items WHERE student_id=? AND text_key=? AND state='rejected' LIMIT 1`).get(input.studentId,key);
 if(rejected)return null;
 return existing(input.studentId,'inferred',key,input.sourceKind,input.sourceRef)??insert(item,text,key,'proposed');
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
export const rejectMemoryItem=(id:number,by:string)=>decide(id,['proposed'],'rejected',by);
export const retireMemoryItem=(id:number,by:string)=>decide(id,['proposed','confirmed'],'retired',by);

/**
 * A trusted writer's current statement for one source (e.g. "homework 12 was
 * graded partial"). Keyed on source: re-running is a no-op, a changed source
 * updates the text in place, and an item the source itself withdrew comes back.
 * An item the tutor retired or a consolidation retired is never revived (null).
 */
export function upsertSourceItem(input:NewItem&{sourceKind:TrustedSource}):MemoryItem|null {
 if(input.tier==='inferred'||!TRUSTED.includes(input.sourceKind))fail('memory_item');
 const {text,key}=validate(input);
 const rows=(handle().prepare('SELECT * FROM student_memory_items WHERE student_id=? AND source_kind=? AND source_ref=? ORDER BY id')
  .all(input.studentId,input.sourceKind,input.sourceRef) as Record<string,unknown>[]).map(decode);
 const current=rows.find(r=>r.state==='confirmed')??rows.find(r=>r.state==='retired'&&r.decidedBy===SOURCE_WITHDRAWN);
 if(!current){
  if(rows.length)return null;
  return insert(input,text,key,'confirmed');
 }
 if(current.text===text&&current.tier===input.tier&&current.section===input.section&&current.subjectKey===(input.subjectKey??null)&&current.state==='confirmed')return current;
 const at=input.at??now();
 handle().prepare(`UPDATE student_memory_items SET text=?,text_key=?,tier=?,section=?,subject_key=?,state='confirmed',decided_at=NULL,decided_by=NULL,updated_at=? WHERE id=?`)
  .run(text,key,input.tier,input.section,input.subjectKey??null,at,current.id);
 return getMemoryItem(current.id);
}
/** The source no longer says this (a grade removed, a note cleared). Reversible by the same source. */
export function withdrawSourceItem(studentId:number,sourceKind:TrustedSource,sourceRef:string):number {
 const at=now();
 return Number(handle().prepare(`UPDATE student_memory_items SET state='retired',decided_at=?,decided_by=?,updated_at=? WHERE student_id=? AND source_kind=? AND source_ref=? AND state='confirmed'`)
  .run(at,SOURCE_WITHDRAWN,at,studentId,sourceKind,sourceRef).changes);
}
/** Every active trusted source ref under a prefix, for writers that re-derive a whole set. */
export function activeSourceRefs(studentId:number,sourceKind:TrustedSource,prefix:string):string[] {
 return (handle().prepare(`SELECT source_ref FROM student_memory_items WHERE student_id=? AND source_kind=? AND state='confirmed' AND substr(source_ref,1,?)=?`)
  .all(studentId,sourceKind,prefix.length,prefix) as {source_ref:string}[]).map(r=>r.source_ref);
}

/* ---- Compilation ---- */

export const TIER_LABEL:Record<MemoryTier,string>={confirmed:'אושר על ידי המורה',measured:'נמדד',family:'דיווח המשפחה',inferred:'השערה שאושרה על ידי המורה'};
export const SECTION_LABEL:Record<MemorySection,string>={'student-visible':'גלוי לתלמיד/ה','tutor-private':'פרטי למורה'};
export const SOURCE_LABEL:Record<MemorySource,string>={report:'דיווח שיעור',plan:'תכנית הלמידה',homework:'שיעורי בית','native-result':'משחק תרגול',intake:'שאלון ההרשמה',tutor:'המורה',generation:'הכנת שיעור',review:'בדיקה',chat:'שאלות התלמיד/ה'};
const TIER_ORDER:MemoryTier[]=['confirmed','family','measured','inferred'];
/** Assessments and evidence are never shown to the student, whatever their section says. */
const STUDENT_EXCLUDED_SOURCES:MemorySource[]=['homework','native-result'];
/** Per group, newest first: older detail is what drops first. */
const GROUP_LIMIT=40;

export function studentAudienceItem(item:MemoryItem):boolean {
 return item.state==='confirmed'&&item.section==='student-visible'&&item.tier!=='measured'&&!STUDENT_EXCLUDED_SOURCES.includes(item.sourceKind);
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
 if(proposed.length)groups.push({key:'proposed',heading:'השערות שטרם אושרו — לא לשימוש כעובדה',section:'tutor-private',tier:'inferred',hypotheses:true,items:proposed});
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
export function compileStudentMemory(studentId:number,audience:MemoryAudience):CompiledMemory {
 if(audience!=='tutor'&&audience!=='student')fail('memory_audience');
 const groups=memoryGroups(listStudentMemory(studentId),audience);
 const title=audience==='student'?'# מה ידוע עליי בלמידה':'# זיכרון למידה (למורה ולבודק)';
 const lines:string[]=[title];const itemIds:number[]=[];let omitted=0;let size=title.length;
 if(!groups.length){
  const text=`${title}\nאין עדיין פריטים מאושרים. אין להניח דבר על התלמיד/ה מעבר למה שנמסר בבקשה.`;
  return {text,hash:sha(text),itemIds};
 }
 const reserve=80;
 for(const group of groups){
  const heading=`## ${audience==='student'?groupHeadingForStudent(group):group.heading}`;
  if(size+heading.length+1>MEMORY_TEXT_LIMIT-reserve){omitted+=group.items.length;continue;}
  lines.push(heading);size+=heading.length+1;
  group.items.forEach((item,index)=>{
   const line=memoryLine(item,audience);
   if(index>=GROUP_LIMIT||size+line.length+1>MEMORY_TEXT_LIMIT-reserve){omitted++;return;}
   lines.push(line);size+=line.length+1;itemIds.push(item.id);
  });
 }
 if(omitted)lines.push(`(${omitted} פריטים ישנים יותר הושמטו מהסיכום)`);
 const text=lines.join('\n');
 return {text,hash:sha(text),itemIds};
}
function groupHeadingForStudent(group:MemoryGroup){return group.tier==='family'?'מה סיפרתם לנו':'מה סיכמנו יחד';}
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
export {MemoryError};
