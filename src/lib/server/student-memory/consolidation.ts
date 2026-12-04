/**
 * Memory upkeep: proposes merges and retirements, never applies them silently.
 *
 * `proposeConsolidation` is pure. It looks only within one section and one tier
 * (merging across either would widen who reads a statement or change how much it
 * is trusted) and proposes:
 *   merge  — exact or near-duplicate texts; the oldest item is kept.
 *   retire — an older confirmed item superseded by a newer confirmed item of the
 *            same source kind about the same subject (e.g. two statuses of one skill).
 * Recording a proposal changes no item, and stores a snapshot of what the tutor
 * is shown: each member's id, state, tier, section, subject and exact text (not
 * the normalized key, which folds `x < 5` and `x > 5` together).
 * The tutor accepts (items retire, with the proposal as the reason) or rejects
 * (nothing changes, and it is not raised again). An acceptance is revalidated
 * against the snapshot first: if any member changed since — its text rewritten
 * by its source, a state decided elsewhere — the proposal goes `stale` and
 * nothing retires, because what the tutor approved is not what would retire.
 */
import {handle,inTransaction} from '../db.ts';
import {decodeMemoryRow,memoryTextKey,type MemoryItem} from './store.ts';

export interface ConsolidationProposal {kind:'merge'|'retire';keepItemId:number;retireItemIds:number[];reason:string}
export interface MemoryChange {id:number;studentId:number;kind:'merge'|'retire';keepItemId:number|null;itemIds:number[];reason:string;state:'proposed'|'accepted'|'rejected'|'stale';createdAt:string;decidedAt:string|null;decidedBy:string|null}

/** Token-set similarity at or above this, with enough tokens to mean something, is a near duplicate. */
export const NEAR_DUPLICATE=0.8;
const MIN_TOKENS=4;

const older=(a:MemoryItem,b:MemoryItem)=>a.createdAt<b.createdAt?-1:a.createdAt>b.createdAt?1:a.id-b.id;
function tokens(text:string){return new Set(memoryTextKey(text).split(' ').filter(Boolean));}
export function nearDuplicate(a:string,b:string):boolean {
 if(memoryTextKey(a)===memoryTextKey(b))return true;
 const x=tokens(a),y=tokens(b);
 if(x.size<MIN_TOKENS||y.size<MIN_TOKENS)return false;
 let shared=0;for(const t of x)if(y.has(t))shared++;
 return shared/(x.size+y.size-shared)>=NEAR_DUPLICATE;
}

export function proposeConsolidation(items:readonly MemoryItem[]):ConsolidationProposal[] {
 const active=[...items].filter(i=>i.state==='confirmed'||i.state==='proposed').sort(older);
 const out:ConsolidationProposal[]=[];
 const retiring=new Set<number>();
 const buckets=new Map<string,MemoryItem[]>();
 for(const i of active){const k=`${i.section}|${i.tier}|${i.state}`;buckets.set(k,[...(buckets.get(k)??[]),i]);}
 for(const bucket of buckets.values()){
  const claimed=new Set<number>();
  for(const keep of bucket){
   if(claimed.has(keep.id))continue;
   const dupes=bucket.filter(o=>o.id!==keep.id&&!claimed.has(o.id)&&older(keep,o)<0&&nearDuplicate(keep.text,o.text));
   if(!dupes.length)continue;
   claimed.add(keep.id);for(const d of dupes){claimed.add(d.id);retiring.add(d.id);}
   out.push({kind:'merge',keepItemId:keep.id,retireItemIds:dupes.map(d=>d.id).sort((a,b)=>a-b),reason:`כפילות של "${keep.text.slice(0,80)}"`});
  }
 }
 const subjects=new Map<string,MemoryItem[]>();
 for(const i of active){
  if(i.state!=='confirmed'||!i.subjectKey||retiring.has(i.id))continue;
  const k=`${i.section}|${i.tier}|${i.sourceKind}|${i.subjectKey}`;subjects.set(k,[...(subjects.get(k)??[]),i]);
 }
 for(const group of subjects.values()){
  if(group.length<2)continue;
  const newest=group[group.length-1];
  for(const old of group.slice(0,-1))out.push({kind:'retire',keepItemId:newest.id,retireItemIds:[old.id],reason:`הוחלף במידע חדש יותר: "${newest.text.slice(0,80)}"`});
 }
 return out.sort((a,b)=>a.retireItemIds[0]-b.retireItemIds[0]||a.kind.localeCompare(b.kind));
}

function decode(r:Record<string,unknown>):MemoryChange {
 return {id:Number(r.id),studentId:Number(r.student_id),kind:r.kind as MemoryChange['kind'],keepItemId:r.keep_item_id==null?null:Number(r.keep_item_id),
  itemIds:JSON.parse(String(r.item_ids)),reason:String(r.reason),state:r.state as MemoryChange['state'],createdAt:String(r.created_at),
  decidedAt:r.decided_at==null?null:String(r.decided_at),decidedBy:r.decided_by==null?null:String(r.decided_by)};
}
export function listMemoryChanges(studentId:number,state?:MemoryChange['state']):MemoryChange[] {
 return (handle().prepare('SELECT * FROM student_memory_changes WHERE student_id=? ORDER BY id').all(studentId) as Record<string,unknown>[])
  .map(decode).filter(c=>!state||c.state===state);
}
export function getMemoryChange(id:number):MemoryChange|null {
 const r=handle().prepare('SELECT * FROM student_memory_changes WHERE id=?').get(id) as Record<string,unknown>|undefined;
 return r?decode(r):null;
}

/** What the tutor is shown for these members; an acceptance must still match it. Null when one is missing. */
function snapshotOf(studentId:number,ids:number[]):string|null {
 const get=handle().prepare('SELECT * FROM student_memory_items WHERE id=? AND student_id=?');
 const out:unknown[]=[];
 for(const id of [...ids].sort((a,b)=>a-b)){
  const r=get.get(id,studentId) as Record<string,unknown>|undefined;if(!r)return null;
  const i=decodeMemoryRow(r);out.push([i.id,i.state,i.tier,i.section,i.subjectKey,i.text]);
 }
 return JSON.stringify(out);
}
const members=(keep:number|null,retire:number[])=>keep===null?retire:[keep,...retire];

/** Runs the pure pass over one student's items and records new proposals. Returns how many were new. */
export function recordConsolidation(studentId:number,at=new Date().toISOString()):number {
 const items=(handle().prepare('SELECT * FROM student_memory_items WHERE student_id=?').all(studentId) as Record<string,unknown>[]).map(decodeMemoryRow);
 const add=handle().prepare(`INSERT OR IGNORE INTO student_memory_changes(student_id,kind,keep_item_id,item_ids,snapshot,reason,state,created_at) VALUES (?,?,?,?,?,?,'proposed',?)`);
 let created=0;
 for(const p of proposeConsolidation(items)){
  const snapshot=snapshotOf(studentId,members(p.keepItemId,p.retireItemIds));if(!snapshot)continue;
  created+=Number(add.run(studentId,p.kind,p.keepItemId,JSON.stringify(p.retireItemIds),snapshot,p.reason,at).changes);
 }
 return created;
}

/**
 * The tutor agreed: the listed items retire, citing this proposal — but only if
 * every member still matches the snapshot the tutor was shown. Otherwise the
 * proposal is marked `stale` and returned with nothing retired.
 */
export function acceptMemoryChange(id:number,by:string):MemoryChange {
 return inTransaction(()=>{
  const change=getMemoryChange(id);
  if(!change||change.state!=='proposed')throw new Error('memory_state');
  const at=new Date().toISOString();
  const stored=(handle().prepare('SELECT snapshot FROM student_memory_changes WHERE id=?').get(id) as {snapshot:string}).snapshot;
  if(snapshotOf(change.studentId,members(change.keepItemId,change.itemIds))!==stored){
   handle().prepare(`UPDATE student_memory_changes SET state='stale',decided_at=?,decided_by=? WHERE id=?`).run(at,by,id);
   return getMemoryChange(id)!;
  }
  const retire=handle().prepare(`UPDATE student_memory_items SET state='retired',decided_at=?,decided_by=?,updated_at=? WHERE id=? AND student_id=? AND state IN ('confirmed','proposed')`);
  for(const item of change.itemIds)retire.run(at,`consolidation:${id}`,at,item,change.studentId);
  handle().prepare(`UPDATE student_memory_changes SET state='accepted',decided_at=?,decided_by=? WHERE id=?`).run(at,by,id);
  return getMemoryChange(id)!;
 },'immediate');
}
export function rejectMemoryChange(id:number,by:string):MemoryChange {
 const at=new Date().toISOString();
 const r=handle().prepare(`UPDATE student_memory_changes SET state='rejected',decided_at=?,decided_by=? WHERE id=? AND state='proposed'`).run(at,by,id);
 if(!r.changes)throw new Error('memory_state');
 return getMemoryChange(id)!;
}
