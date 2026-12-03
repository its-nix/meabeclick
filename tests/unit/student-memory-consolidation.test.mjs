import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'student-memory-consolidation-')),'db.sqlite');
const C=await import('../../src/lib/server/student-memory/consolidation.ts');
const M=await import('../../src/lib/server/student-memory/store.ts');
const E=await import('../../src/lib/server/entities.ts');

const item=(id,over={})=>({id,studentId:1,tier:'confirmed',section:'tutor-private',text:'x',sourceKind:'tutor',sourceRef:'r'+id,subjectKey:null,state:'confirmed',createdAt:`2026-11-0${id}T10:00:00.000Z`,updatedAt:'',decidedAt:null,decidedBy:null,...over});

test('exact and near duplicates in one section and tier become one merge proposal that keeps the oldest',()=>{
 const items=[item(1,{text:'Prefers a worked example before practice'}),item(2,{text:'prefers a worked example before practice!'}),item(3,{text:'Prefers a worked example before the practice'}),item(4,{text:'Loves geometry'})];
 const out=C.proposeConsolidation(items);
 assert.deepEqual(out,[{kind:'merge',keepItemId:1,retireItemIds:[2,3],reason:out[0].reason}]);
 assert.match(out[0].reason,/כפילות/);
});

test('duplicates are never merged across sections or tiers, since that would widen who reads them',()=>{
 const out=C.proposeConsolidation([item(1,{text:'Goal: pass the exam'}),item(2,{text:'Goal: pass the exam',section:'student-visible'}),item(3,{text:'Goal: pass the exam',tier:'family',sourceKind:'intake'})]);
 assert.deepEqual(out,[]);
});

test('an older confirmed item is proposed for retirement when a newer one of the same source kind covers the same subject',()=>{
 const items=[item(1,{sourceKind:'plan',subjectKey:'skill:7',text:'Fractions: guided'}),item(2,{sourceKind:'plan',subjectKey:'skill:7',text:'Fractions: independent'}),
  item(3,{sourceKind:'plan',subjectKey:'skill:8',text:'Decimals: guided'}),item(4,{sourceKind:'homework',subjectKey:'skill:7',tier:'measured',text:'Fractions homework: ok'})];
 const out=C.proposeConsolidation(items);
 assert.deepEqual(out.map(p=>[p.kind,p.keepItemId,p.retireItemIds]),[['retire',2,[1]]]);
});

test('retired, rejected and unrelated items produce nothing, and the result is order independent',()=>{
 const items=[item(1,{text:'Same text',state:'retired'}),item(2,{text:'Same text'}),item(3,{text:'Same text',state:'rejected'})];
 assert.deepEqual(C.proposeConsolidation(items),[]);
 const many=[item(5,{text:'Needs breaks every twenty minutes'}),item(6,{text:'needs breaks every twenty minutes.'}),item(1,{sourceKind:'plan',subjectKey:'s',text:'a'}),item(2,{sourceKind:'plan',subjectKey:'s',text:'b'})];
 assert.deepEqual(C.proposeConsolidation(many),C.proposeConsolidation([...many].reverse()));
});

test('recorded proposals never delete: acceptance retires, rejection keeps, and a decided proposal is not raised again',()=>{
 const account=E.createAccount({name:'Consolidation family',credential:'cons-acc'});
 const s=E.createStudent({code:'cons-1',name:'Synthetic',accountId:account.id,credential:'cons-st'}).id;
 const a=M.addMemoryItem({studentId:s,tier:'confirmed',section:'tutor-private',text:'Works best with short tasks',sourceKind:'tutor',sourceRef:'a'});
 const b=M.addMemoryItem({studentId:s,tier:'confirmed',section:'tutor-private',text:'works best with short tasks.',sourceKind:'report',sourceRef:'report:9:note'});
 const p1=M.upsertSourceItem({studentId:s,tier:'confirmed',section:'tutor-private',sourceKind:'plan',sourceRef:'plan-event:1',subjectKey:'skill:3',text:'Ratios: guided',at:'2026-11-01T00:00:00.000Z'});
 const p2=M.upsertSourceItem({studentId:s,tier:'confirmed',section:'tutor-private',sourceKind:'plan',sourceRef:'plan-event:2',subjectKey:'skill:3',text:'Ratios: independent',at:'2026-11-02T00:00:00.000Z'});
 assert.equal(C.recordConsolidation(s),2);assert.equal(C.recordConsolidation(s),0);
 const changes=C.listMemoryChanges(s);assert.equal(changes.length,2);
 assert.equal(M.listStudentMemory(s).filter(i=>i.state==='confirmed').length,4,'proposals change nothing by themselves');
 const merge=changes.find(c=>c.kind==='merge'),retire=changes.find(c=>c.kind==='retire');
 assert.equal(merge.keepItemId,a.id);assert.deepEqual(merge.itemIds,[b.id]);
 C.acceptMemoryChange(merge.id,'tutor');
 assert.equal(M.getMemoryItem(b.id).state,'retired');assert.equal(M.getMemoryItem(a.id).state,'confirmed');
 C.rejectMemoryChange(retire.id,'tutor');
 assert.equal(M.getMemoryItem(p1.id).state,'confirmed');assert.equal(M.getMemoryItem(p2.id).state,'confirmed');
 assert.equal(C.recordConsolidation(s),0,'a rejected proposal is not raised again');
 assert.throws(()=>C.acceptMemoryChange(retire.id,'tutor'),/memory_state/);
});
