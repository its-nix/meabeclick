import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'student-memory-')),'db.sqlite');
const M=await import('../../src/lib/server/student-memory/store.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const E=await import('../../src/lib/server/entities.ts');
let serial=0;
function student(){const n=++serial;const account=E.createAccount({name:'Synthetic family '+n,credential:'memory-acc-'+n});return E.createStudent({code:'memory-'+n,name:'Synthetic '+n,accountId:account.id,credential:'memory-st-'+n}).id;}
const add=(studentId,over={})=>M.addMemoryItem({studentId,tier:'confirmed',section:'tutor-private',text:'Prefers worked examples first',sourceKind:'tutor',sourceRef:'manual-1',...over});

test('the student audience never sees tutor-private, measured or unconfirmed inferred items',()=>{
 const s=student();
 add(s,{section:'student-visible',text:'Goal: pass the 3-unit exam',sourceRef:'goal'});
 add(s,{text:'Avoids asking for help when stuck',sourceRef:'private'});
 add(s,{tier:'measured',sourceKind:'native-result',text:'Practiced fractions: 3/4',sourceRef:'native:1'});
 add(s,{tier:'family',section:'student-visible',sourceKind:'intake',text:'Grade: 11',sourceRef:'intake:grade'});
 const hypothesis=M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'run-1',text:'Seems to confuse area and perimeter',section:'student-visible'});
 assert.equal(hypothesis.state,'proposed');assert.equal(hypothesis.tier,'inferred');
 const view=M.compileStudentMemory(s,'student');
 assert.match(view.text,/pass the 3-unit exam/);assert.match(view.text,/Grade: 11/);
 assert.doesNotMatch(view.text,/Avoids asking/);assert.doesNotMatch(view.text,/3\/4/);assert.doesNotMatch(view.text,/area and perimeter/);
 assert.equal(view.itemIds.length,2);
 const tutor=M.compileStudentMemory(s,'tutor');
 for(const t of ['pass the 3-unit exam','Avoids asking','3/4','Grade: 11','area and perimeter'])assert.ok(tutor.text.includes(t),t);
 assert.match(tutor.text,/השערות שטרם אושרו[\s\S]*area and perimeter/);
});

test('measured items cannot be student-visible and trusted writers cannot add proposals',()=>{
 const s=student();
 assert.throws(()=>add(s,{tier:'measured',section:'student-visible',sourceKind:'homework'}),/memory_item/);
 assert.throws(()=>add(s,{tier:'inferred',sourceKind:'generation'}),/memory_item/);
 assert.throws(()=>M.proposeStudentMemory({studentId:s,sourceKind:'report',sourceRef:'x',text:'y'}),/memory_item/);
 assert.throws(()=>add(s,{text:''}),/memory_item/);
});

test('dedupe: the same student, tier, normalized text and source is one item',()=>{
 const s=student();
 const a=add(s,{text:'Likes   visual   diagrams.'}),b=add(s,{text:'likes visual diagrams'});
 assert.equal(a.id,b.id);
 assert.equal(M.listStudentMemory(s).length,1);
 const p1=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'Gets anxious before tests'});
 const p2=M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c1',text:'gets anxious before tests!'});
 assert.equal(p1.id,p2.id);
});

test('confirm, reject and retire are one-way decisions, and a rejected hypothesis is never proposed again',()=>{
 const s=student();
 const p=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'r1',text:'Struggles with negative numbers'});
 assert.equal(M.rejectMemoryItem(p.id,'tutor').state,'rejected');
 assert.throws(()=>M.confirmMemoryItem(p.id,'tutor'),/memory_state/);
 assert.equal(M.proposeStudentMemory({studentId:s,sourceKind:'generation',sourceRef:'g9',text:'struggles with negative numbers'}),null);
 const q=M.proposeStudentMemory({studentId:s,sourceKind:'review',sourceRef:'r2',text:'Reads questions carefully'});
 const c=M.confirmMemoryItem(q.id,'tutor');assert.equal(c.state,'confirmed');assert.equal(c.decidedBy,'tutor');
 assert.match(M.compileStudentMemory(s,'tutor').text,/Reads questions carefully/);
 assert.equal(M.retireMemoryItem(q.id,'tutor').state,'retired');
 assert.doesNotMatch(M.compileStudentMemory(s,'tutor').text,/Reads questions carefully/);
});

test('trusted source upserts are idempotent, update in place, withdraw, and never revive a tutor decision',()=>{
 const s=student();
 const a=M.upsertSourceItem({studentId:s,tier:'measured',section:'tutor-private',sourceKind:'homework',sourceRef:'homework:1',text:'Homework A: partial'});
 assert.equal(M.upsertSourceItem({studentId:s,tier:'measured',section:'tutor-private',sourceKind:'homework',sourceRef:'homework:1',text:'Homework A: partial'}).id,a.id);
 const b=M.upsertSourceItem({studentId:s,tier:'measured',section:'tutor-private',sourceKind:'homework',sourceRef:'homework:1',text:'Homework A: ok'});
 assert.equal(b.id,a.id);assert.equal(b.text,'Homework A: ok');assert.equal(M.listStudentMemory(s).length,1);
 M.withdrawSourceItem(s,'homework','homework:1');assert.equal(M.listStudentMemory(s)[0].state,'retired');
 assert.equal(M.upsertSourceItem({studentId:s,tier:'measured',section:'tutor-private',sourceKind:'homework',sourceRef:'homework:1',text:'Homework A: ok'}).state,'confirmed');
 M.retireMemoryItem(a.id,'tutor');
 assert.equal(M.upsertSourceItem({studentId:s,tier:'measured',section:'tutor-private',sourceKind:'homework',sourceRef:'homework:1',text:'Homework A: redo'}),null);
 assert.equal(M.listStudentMemory(s)[0].state,'retired');
});

test('compiled memory is deterministic, bounded and hash-stable; private and proposed additions do not move the student hash',()=>{
 const s=student();
 add(s,{section:'student-visible',text:'Goal: geometry proofs',sourceRef:'g1'});
 const first=M.compileStudentMemory(s,'student'),again=M.compileStudentMemory(s,'student');
 assert.equal(first.hash,again.hash);assert.equal(first.text,again.text);assert.match(first.hash,/^[a-f0-9]{64}$/);
 const tutorBefore=M.compileStudentMemory(s,'tutor').hash;
 add(s,{text:'Private observation',sourceRef:'p1'});
 M.proposeStudentMemory({studentId:s,sourceKind:'chat',sourceRef:'c',text:'Maybe tired on Sundays',section:'student-visible'});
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
 assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(s,'measured','student-visible','x','x','homework','h','confirmed',at,at),/CHECK/);
 assert.throws(()=>handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).run(s,'confirmed','tutor-private','x','x','tutor','h','proposed',at,at),/CHECK/);
});
