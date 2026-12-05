import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'student-memory-')),'db.sqlite');
const M=await import('../../src/lib/server/student-memory/store.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const E=await import('../../src/lib/server/entities.ts');
const {seedMemory}=await import('./student-memory-seed.mjs');
let serial=0;
function student(){const n=++serial;const account=E.createAccount({name:'Synthetic family '+n,credential:'memory-acc-'+n});return E.createStudent({code:'memory-'+n,name:'Synthetic '+n,accountId:account.id,credential:'memory-st-'+n}).id;}
const add=(studentId,over={})=>seedMemory(handle,M,{studentId,tier:'confirmed',section:'tutor-private',text:'Prefers worked examples first',sourceKind:'tutor',sourceRef:'manual-1',...over});

test('the student audience never sees tutor-private, measured or unconfirmed inferred items',()=>{
 const s=student();
 add(s,{text:'Avoids asking for help when stuck',sourceRef:'private'});
 add(s,{tier:'measured',sourceKind:'native-result',text:'Practiced fractions: 3/4',sourceRef:'native:1'});
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',text:'כיתה: כיתה יא',sourceRef:'intake:grade'});
 const hypothesis=M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'run-1',text:'Seems to confuse area and perimeter'});
 assert.equal(hypothesis.state,'proposed');assert.equal(hypothesis.tier,'inferred');assert.equal(hypothesis.section,'tutor-private');
 const confirmed=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'run-2',text:'Possible number sense gap'});
 M.confirmMemoryItem(confirmed.id,'tutor');
 const view=M.compileStudentMemory(s,'student');
 assert.match(view.text,/כיתה יא/);
 assert.doesNotMatch(view.text,/Avoids asking/);assert.doesNotMatch(view.text,/3\/4/);assert.doesNotMatch(view.text,/area and perimeter/);
 assert.equal(view.itemIds.length,1);
 const tutor=M.compileStudentMemory(s,'tutor');
 for(const t of ['Avoids asking','3/4','כיתה יא'])assert.ok(tutor.text.includes(t),t);
 assert.doesNotMatch(tutor.text,/area and perimeter|number sense gap|השערה|השערות/);
 assert.equal(tutor.itemIds.length,3);
});

test('the student compile enforces a source-and-field allowlist whatever the stored label says',()=>{
 const s=student();
 // Every row below claims to be student-visible. Only a validated grade or Bagrut-unit value may pass.
 add(s,{section:'student-visible',sourceKind:'plan',sourceRef:'plan:1:goal',text:'Assessment: 42/100. Solution: x=9.'});
 add(s,{section:'student-visible',sourceKind:'tutor',sourceRef:'tutor-note',text:'Tutor note: weak at algebra'});
 add(s,{section:'student-visible',sourceKind:'report',sourceRef:'report:1:note',text:'Report note: struggled'});
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',sourceRef:'intake:goals',text:'Family goal: 90+'});
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',sourceRef:'intake:grade',text:'כיתה: Assessment 42/100'});
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',sourceRef:'intake:bagrut-units',text:'בגרות במתמטיקה: 7 יחידות'});
 const p=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'Hypothesis: anxious about tests'});
 M.confirmMemoryItem(p.id,'tutor');
 assert.throws(()=>handle().prepare(`UPDATE student_memory_items SET section='student-visible' WHERE id=?`).run(p.id),/CHECK/,'a hypothesis stays tutor-private even once confirmed');
 const view=M.compileStudentMemory(s,'student');
 assert.deepEqual(view.itemIds,[],view.text);
 assert.doesNotMatch(view.text,/42\/100|x=9|weak at algebra|struggled|90\+|7 יחידות|anxious/);
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',sourceRef:'intake:bagrut-units',text:'בגרות במתמטיקה: 5 יחידות'});
 assert.match(M.compileStudentMemory(s,'student').text,/5 יחידות/);
});

test('a proposal is always tutor-private, whatever section the caller asks for',()=>{
 const s=student();
 const p=M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'g',text:'Likes puzzles',section:'student-visible'});
 assert.equal(p.section,'tutor-private');
});

test('generic trusted writers are not exported from the store',()=>{
 for(const name of ['addMemoryItem','upsertSourceItem','withdrawSourceItem','activeSourceRefs'])assert.equal(M[name],undefined,name);
});

test('a trusted source cannot propose, and an empty proposal is refused',()=>{
 const s=student();
 assert.throws(()=>M.proposeStudentMemory({studentId:s,sourceKind:'report',sourceRef:'x',text:'y'}),/memory_item/);
 assert.throws(()=>M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'x',text:' '}),/memory_item/);
});

test('dedupe: one hypothesis per student and normalized text, across sources and runs',()=>{
 const s=student();
 const p1=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'Gets anxious before tests'});
 const p2=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'gets anxious before tests!'});
 assert.equal(p1.id,p2.id);
 const p3=M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'run-7',text:'Gets anxious before tests.'});
 const p4=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'run-8',text:'gets  anxious before TESTS'});
 assert.equal(p3.id,p1.id,'another run restating it does not add a second pending row');assert.equal(p4.id,p1.id);
 assert.equal(M.listStudentMemory(s).length,1);
});

test('rejecting a hypothesis rejects every matching pending row and blocks re-proposal',()=>{
 const s=student(),at=new Date().toISOString();
 const p=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'Prefers mornings'});
 M.rejectMemoryItem(p.id,'tutor');
 for(const [kind,ref] of [['chat','c2'],['generation','g1'],['review','r1']])
  assert.equal(M.proposeStudentMemory({studentId:s,sourceKind:kind,sourceRef:ref,text:'prefers mornings!'}),null);
 assert.equal(M.listStudentMemory(s).length,1);
 // The database itself refuses a second inferred row with the same normalized text.
 assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
  .run(s,'inferred','tutor-private','Prefers mornings','prefers mornings','generation','other','proposed',at,at),/UNIQUE/);
});

test('confirm, reject and retire are one-way decisions, and a rejected hypothesis is never proposed again',()=>{
 const s=student();
 const p=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'r1',text:'Struggles with negative numbers'});
 assert.equal(M.rejectMemoryItem(p.id,'tutor').state,'rejected');
 assert.throws(()=>M.confirmMemoryItem(p.id,'tutor'),/memory_state/);
 assert.equal(M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'g9',text:'struggles with negative numbers'}),null);
 const q=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'r2',text:'Reads questions carefully'});
 const c=M.confirmMemoryItem(q.id,'tutor');assert.equal(c.state,'confirmed');assert.equal(c.decidedBy,'tutor');
 assert.deepEqual(M.listStudentMemory(s,['confirmed']).map(i=>i.id),[q.id]);
 assert.equal(M.retireMemoryItem(q.id,'tutor').state,'retired');
 assert.deepEqual(M.listStudentMemory(s,['confirmed']),[]);
});

test('compiled memory is deterministic, bounded and hash-stable; private and proposed additions do not move the student hash',()=>{
 const s=student();
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',text:'כיתה: כיתה ט',sourceRef:'intake:grade'});
 const first=M.compileStudentMemory(s,'student'),again=M.compileStudentMemory(s,'student');
 assert.equal(first.hash,again.hash);assert.equal(first.text,again.text);assert.match(first.hash,/^[a-f0-9]{64}$/);
 const tutorBefore=M.compileStudentMemory(s,'tutor').hash;
 add(s,{text:'Private observation',sourceRef:'p1'});
 M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c',text:'Maybe tired on Sundays'});
 assert.equal(M.compileStudentMemory(s,'student').hash,first.hash);
 assert.notEqual(M.compileStudentMemory(s,'tutor').hash,tutorBefore);
 for(let i=0;i<120;i++)add(s,{text:`Observation number ${i} `+'x'.repeat(300),sourceRef:'bulk-'+i});
 const big=M.compileStudentMemory(s,'tutor');
 assert.ok(big.text.length<=M.MEMORY_TEXT_LIMIT,String(big.text.length));
 assert.equal(big.hash,M.compileStudentMemory(s,'tutor').hash);
 assert.match(big.text,/הושמטו/);
});

test('unknown stays unknown: a student with no items compiles to an explicit empty memory',()=>{
 const s=student();
 const view=M.compileStudentMemory(s,'student');
 assert.deepEqual(view.itemIds,[]);
 assert.match(view.text,/אין עדיין/);
 assert.equal(view.hash,M.compileStudentMemory(s,'student').hash);
});

test('the schema itself refuses a student-visible measured item and an unproposed hypothesis',()=>{
 const s=student(),at=new Date().toISOString();
 for(const state of ['confirmed','rejected','retired'])
  assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(s,'inferred','tutor-private','y'+state,'y'+state,'generation','h',state,at,at),/proposed/,state);
 assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(s,'measured','student-visible','x','x','homework','h','confirmed',at,at),/CHECK/);
 assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(s,'confirmed','tutor-private','x','x','tutor','h','proposed',at,at),/CHECK/);
});

test('brief observations suppress their matching plan events without suppressing other evidence',()=>{
 const s=student();
 add(s,{sourceKind:'plan',sourceRef:'plan-event:21',text:'Already in the brief'});
 add(s,{sourceKind:'plan',sourceRef:'plan-event:22',text:'Older learning evidence'});
 const view=M.compileStudentMemory(s,'tutor',[21]);
 assert.doesNotMatch(view.text,/Already in the brief/);
 assert.match(view.text,/Older learning evidence/);
 assert.equal(view.itemIds.length,1);
});
