import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'student-memory-writers-')),'db.sqlite');
const E=await import('../../src/lib/server/entities.ts');
const P=await import('../../src/lib/server/plans/store.ts');
const R=await import('../../src/lib/server/reports/store.ts');
const L=await import('../../src/lib/server/lessons.ts');
const I=await import('../../src/lib/server/booking-intake.ts');
const M=await import('../../src/lib/server/student-memory/store.ts');
const W=await import('../../src/lib/server/student-memory/writers.ts');
const Cons=await import('../../src/lib/server/student-memory/consolidation.ts');
const {handle,inTransaction}=await import('../../src/lib/server/db.ts');

const template={id:'demo',version:1,subject:'מתמטיקה',track:'5 יח״ל',reviewed:null,
 topics:[{key:'t',title:'נושא',branches:[{key:'t.b',title:'ענף',skills:[{key:'t.b.a',title:'חוקי חזקות',requires:[]},{key:'t.b.b',title:'כלל המנה',requires:['t.b.a']}]}]}]};
let seq=0;
function scenario(){
 seq++;
 const account=E.createAccount({name:`משפחה ${seq}`,phone:null,credential:'x'});
 const student=E.createStudent({code:`memkid${seq}`,name:`תלמיד ${seq}`,accountId:account.id,credential:'x'});
 E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה יא',teacherId:null});
 const enrollment=E.enrollmentsForStudent(student.id)[0];
 handle().prepare(`INSERT INTO bookings_v2 (student_id,enrollment_id,start,"end",duration,at,status) VALUES (?,?,?,?,90,'2026-05-01T00:00:00.000Z','confirmed')`)
  .run(student.id,enrollment.id,'2026-06-01T14:00:00.000Z','2026-06-01T15:30:00.000Z');
 const bookingId=Number(handle().prepare('SELECT id FROM bookings_v2 ORDER BY id DESC LIMIT 1').get().id);
 const planId=P.createPlan({studentId:student.id,enrollmentId:enrollment.id,template,goal:'בגרות בקיץ'});
 const skills=P.planData(planId).nodes.filter(n=>n.kind==='skill');
 return {studentId:student.id,bookingId,planId,skills};
}
const items=(s)=>M.listStudentMemory(s);
const active=(s)=>M.listStudentMemory(s,['confirmed']);

test('filing a report writes tutor-private confirmed items, and re-filing is idempotent',()=>{
 const s=scenario();
 const filing={bookingId:s.bookingId,note:'עבדנו על חזקות, צריך עוד תרגול',entries:[{nodeId:s.skills[0].id,status:'guided'}],coveredSkillIds:[s.skills[0].id,s.skills[1].id],expectedFiling:0};
 R.fileReport(filing);
 const first=active(s.studentId);
 const note=first.find(i=>i.sourceRef.endsWith(':note')),coverage=first.find(i=>i.sourceRef.endsWith(':coverage')),status=first.find(i=>i.sourceKind==='plan'&&i.subjectKey===`skill:${s.skills[0].id}`);
 assert.ok(note&&coverage&&status,JSON.stringify(first.map(i=>i.sourceRef)));
 for(const i of [note,coverage,status]){assert.equal(i.tier,'confirmed');assert.equal(i.section,'tutor-private');}
 assert.match(note.text,/צריך עוד תרגול/);assert.match(coverage.text,/חוקי חזקות/);assert.match(coverage.text,/כלל המנה/);assert.match(status.text,/בתרגול מודרך/);
 const goal=first.find(i=>i.sourceRef===`plan:${s.planId}:goal`);
 assert.equal(goal.section,'tutor-private','a plan goal is tutor free text: never auto-visible');assert.match(goal.text,/בגרות בקיץ/);
 W.rememberReport(R.reportForBooking(s.bookingId).id);
 assert.equal(items(s.studentId).length,first.length,'re-running the writer adds nothing');
 R.fileReport({...filing,note:null,expectedFiling:R.lastReportFiling(R.reportForBooking(s.bookingId).id)});
 assert.ok(!active(s.studentId).some(i=>i.sourceRef.endsWith(':note')),'a cleared note withdraws its item');
 assert.doesNotMatch(M.compileStudentMemory(s.studentId,'student').text,/צריך עוד תרגול|בתרגול מודרך|חוקי חזקות/);
});

test('a memory write failure never fails report filing',()=>{
 const s=scenario();
 handle().exec(`CREATE TRIGGER memory_down BEFORE INSERT ON student_memory_items BEGIN SELECT RAISE(ABORT,'memory down'); END;`);
 const errors=[];const original=console.error;console.error=(...a)=>errors.push(a.join(' '));
 try{
  const id=R.fileReport({bookingId:s.bookingId,note:'הערה',entries:[{nodeId:s.skills[0].id,status:'independent'}]});
  assert.ok(R.reportForBooking(s.bookingId));assert.equal(R.reportForBooking(s.bookingId).id,id);
  assert.equal(handle().prepare(`SELECT count(*) n FROM plan_events WHERE report_id=? AND type='status'`).get(id).n,1);
  assert.equal(items(s.studentId).length,0);
  assert.ok(errors.some(e=>/student-memory/.test(e)));
 }finally{console.error=original;handle().exec('DROP TRIGGER memory_down');}
});

test('a writer that fails part-way rolls back its own rows and a replay recovers',()=>{
 const s=scenario();
 handle().exec(`CREATE TRIGGER memory_partial BEFORE INSERT ON student_memory_items WHEN NEW.source_ref LIKE '%:coverage' BEGIN SELECT RAISE(ABORT,'partial'); END;`);
 const original=console.error;console.error=()=>{};
 try{
  R.fileReport({bookingId:s.bookingId,note:'הערה',entries:[],coveredSkillIds:[s.skills[0].id],expectedFiling:0});
  assert.equal(items(s.studentId).length,0,'the note item written before the failure rolled back with it');
 }finally{console.error=original;handle().exec('DROP TRIGGER memory_partial');}
 W.rememberReport(R.reportForBooking(s.bookingId).id);
 assert.ok(active(s.studentId).some(i=>i.sourceRef.endsWith(':coverage')),'a later replay recovers');
});

test('plan status corrections retire the corrected statement and goal edits update in place',()=>{
 const s=scenario();
 P.addStatusEvent(s.planId,s.skills[1].id,'started',{note:'רק התחלנו',evidence:'lesson'});
 const firstEvent=P.planData(s.planId).events.filter(e=>e.type==='status').at(-1);
 P.correctStatusEvent(s.planId,firstEvent.id,'with_help',{evidence:'homework'});
 const statuses=active(s.studentId).filter(i=>i.sourceKind==='plan'&&i.subjectKey===`skill:${s.skills[1].id}`);
 assert.equal(statuses.length,1);assert.match(statuses[0].text,/בוצע עם עזרה/);assert.equal(statuses[0].section,'tutor-private');
 P.updateGoal(s.planId,'5 יחידות במועד חורף','2027-01-20','גאומטריה');
 const goal=active(s.studentId).filter(i=>i.sourceRef===`plan:${s.planId}:goal`);
 assert.equal(goal.length,1);assert.match(goal[0].text,/5 יחידות במועד חורף/);assert.match(goal[0].text,/2027-01-20/);
 const focus=active(s.studentId).find(i=>i.sourceRef===`plan:${s.planId}:focus`);assert.equal(focus.section,'tutor-private');
 assert.equal(goal[0].section,'tutor-private');
 assert.doesNotMatch(M.compileStudentMemory(s.studentId,'student').text,/5 יחידות במועד חורף|גאומטריה|בוצע עם עזרה/);
});

test('graded homework is measured, tutor-private, never carries the answer key, and un-grading withdraws it',()=>{
 const s=scenario();
 const id=L.addHomework({studentId:s.studentId,task:'תרגילים 1-5 בחזקות',answer:'סוד: 2^5=32',nodeId:s.skills[0].id});
 L.gradeHomework(id,'partial');
 let item=active(s.studentId).find(i=>i.sourceRef===`homework:${id}`);
 assert.equal(item.tier,'measured');assert.equal(item.section,'tutor-private');assert.match(item.text,/חלקית/);assert.doesNotMatch(item.text,/סוד|32/);
 L.gradeHomework(id,'partial');assert.equal(items(s.studentId).filter(i=>i.sourceKind==='homework').length,1);
 L.gradeHomework(id,'ok');item=M.getMemoryItem(item.id);assert.match(item.text,/יפה מאוד/);
 L.gradeHomework(id,null);assert.equal(M.getMemoryItem(item.id).state,'retired');
 const gone=L.addHomework({studentId:s.studentId,task:'משימה שתימחק',nodeId:null});L.gradeHomework(gone,'ok');
 const goneItem=active(s.studentId).find(i=>i.sourceRef===`homework:${gone}`);assert.ok(goneItem);
 L.deleteHomework(gone);assert.equal(M.getMemoryItem(goneItem.id).state,'retired','a deleted task withdraws its grade');
 assert.doesNotMatch(M.compileStudentMemory(s.studentId,'student').text,/חזקות/);
 const kept=L.addHomework({studentId:s.studentId,task:'משימה שהמורה הוציאה',nodeId:null});L.gradeHomework(kept,'ok');
 const keptItem=active(s.studentId).find(i=>i.sourceRef===`homework:${kept}`);
 M.retireMemoryItem(keptItem.id,'tutor');L.gradeHomework(kept,'redo');
 assert.equal(M.getMemoryItem(keptItem.id).state,'retired','a tutor retirement is never revived by its source');
 assert.equal(items(s.studentId).filter(i=>i.sourceRef===`homework:${kept}`).length,1);
});

test('native game results summarise decisive rounds only, idempotently',()=>{
 const s=scenario();
 const add=(round,outcome,skill=String(s.skills[0].id))=>handle().prepare(`INSERT INTO native_results(student_id,booking_id,game_id,round_id,skill_node_id,outcome,attempts,at) VALUES (?,?,?,?,?,?,1,?)`)
  .run(s.studentId,s.bookingId,'g1',round,skill,outcome,new Date().toISOString());
 add('r1','correct');add('r2','incorrect');add('r2','assisted');add('r3','incorrect');add('r4','awaiting-review');add('r1','incorrect');
 W.rememberNativeGame(s.studentId,s.bookingId,'g1');W.rememberNativeGame(s.studentId,s.bookingId,'g1');
 const rows=items(s.studentId).filter(i=>i.sourceKind==='native-result');
 assert.equal(rows.length,1);
 assert.equal(rows[0].tier,'measured');assert.equal(rows[0].section,'tutor-private');
 assert.match(rows[0].text,/חוקי חזקות/);assert.match(rows[0].text,/1 מתוך 3/);assert.match(rows[0].text,/1 בעזרה/);
 // An undecided round on another skill is not evidence about that skill.
 add('r5','awaiting-review',String(s.skills[1].id));W.rememberNativeGame(s.studentId,s.bookingId,'g1');
 assert.doesNotMatch(items(s.studentId).find(i=>i.sourceKind==='native-result').text,/כלל המנה/);
 W.rememberNativeGame(s.studentId,s.bookingId,'unknown-game');
 assert.equal(items(s.studentId).filter(i=>i.sourceKind==='native-result').length,1,'unknown stays unknown');
});

test('booking intake writes family items: structured facts visible, free text private',()=>{
 const s=scenario();
 I.saveLearnerIntake(s.studentId,{grade:'כיתה יא',bagrutUnits:5,goals:'להגיע ל-90',difficulties:'לחץ במבחנים',schoolTopics:'אינטגרלים',upcomingExamDate:'2027-01-10',upcomingExamNote:'מתכונת'});
 W.rememberIntake(s.studentId);W.rememberIntake(s.studentId);
 const rows=active(s.studentId).filter(i=>i.sourceKind==='intake');
 assert.ok(rows.every(i=>i.tier==='family'));
 const by=ref=>rows.find(i=>i.sourceRef===ref);
 assert.equal(by('intake:grade').section,'student-visible');assert.equal(by('intake:bagrut-units').section,'student-visible');
 for(const ref of ['intake:goals','intake:difficulties','intake:school-topics','intake:exam'])assert.equal(by(ref).section,'tutor-private',ref);
 const student=M.compileStudentMemory(s.studentId,'student').text;
 assert.match(student,/כיתה יא/);assert.doesNotMatch(student,/לחץ במבחנים|להגיע ל-90/);
 I.saveLearnerIntake(s.studentId,{},['difficulties']);W.rememberIntake(s.studentId);
 assert.ok(!active(s.studentId).some(i=>i.sourceRef==='intake:difficulties'));
 assert.equal(items(s.studentId).filter(i=>i.sourceKind==='intake').length,rows.length,'no duplicates on re-run');
});

test('intake grade free text is never student-visible; only a value from the booking grade vocabulary is',()=>{
 const s=scenario();
 I.saveLearnerIntake(s.studentId,{grade:'Assessment: 42/100. Solution: x=9.'});
 W.rememberIntake(s.studentId);
 const grade=active(s.studentId).find(i=>i.sourceRef==='intake:grade');
 assert.ok(grade,'the family\'s answer is kept for the tutor');assert.equal(grade.section,'tutor-private');
 assert.doesNotMatch(M.compileStudentMemory(s.studentId,'student').text,/42\/100|x=9|Assessment/);
 I.saveLearnerIntake(s.studentId,{grade:'כיתה ט\''});W.rememberIntake(s.studentId);
 const valid=active(s.studentId).find(i=>i.sourceRef==='intake:grade');
 assert.equal(valid.section,'student-visible');assert.equal(valid.text,'כיתה: כיתה ט');
 assert.match(M.compileStudentMemory(s.studentId,'student').text,/כיתה ט/);
});

test('inside a caller\'s transaction a failed memory write rolls back only its own rows',async()=>{
 const {inTransaction}=await import('../../src/lib/server/db.ts');
 const s=scenario();
 const id=L.addHomework({studentId:s.studentId,task:'תרגיל',nodeId:null});
 handle().exec(`CREATE TRIGGER memory_tx_down BEFORE INSERT ON student_memory_items BEGIN SELECT RAISE(ABORT,'down'); END;`);
 const original=console.error;console.error=()=>{};
 try{inTransaction(()=>{L.gradeHomework(id,'redo');});}
 finally{console.error=original;handle().exec('DROP TRIGGER memory_tx_down');}
 assert.equal(handle().prepare('SELECT grade FROM homework WHERE id=?').get(id).grade,'redo','the caller\'s write committed');
 assert.equal(items(s.studentId).filter(i=>i.sourceKind==='homework').length,0);
});

test('a ROLLBACK raised by a memory write inside a caller transaction never leaves later caller writes autocommitted',()=>{
 const s=scenario();
 const id=L.addHomework({studentId:s.studentId,task:'תרגיל רולבק',nodeId:null});
 handle().exec(`CREATE TRIGGER memory_rollback BEFORE INSERT ON student_memory_items BEGIN SELECT RAISE(ROLLBACK,'memory rolled back'); END;`);
 const original=console.error;console.error=()=>{};
 try{
  assert.throws(()=>inTransaction(()=>{
   L.gradeHomework(id,'redo');
   L.addHomework({studentId:s.studentId,task:'sentinel-after-memory',nodeId:null});
   throw new Error('caller fails later');
  }),/caller fails later/);
  assert.equal(handle().prepare(`SELECT count(*) n FROM homework WHERE task='sentinel-after-memory'`).get().n,0,'the caller\'s later write rolled back with it');
  assert.equal(handle().prepare('SELECT grade FROM homework WHERE id=?').get(id).grade,null);
  inTransaction(()=>{L.gradeHomework(id,'partial');L.addHomework({studentId:s.studentId,task:'sentinel-kept',nodeId:null});});
  assert.equal(handle().prepare('SELECT grade FROM homework WHERE id=?').get(id).grade,'partial','memory runs after the commit and cannot undo it');
  assert.equal(handle().prepare(`SELECT count(*) n FROM homework WHERE task='sentinel-kept'`).get().n,1);
  assert.equal(handle().isTransaction,false);
 }finally{console.error=original;handle().exec('DROP TRIGGER memory_rollback');}
 assert.equal(items(s.studentId).filter(i=>i.sourceKind==='homework').length,0);
});

test('a memory write that ends a raw caller transaction propagates instead of being swallowed',()=>{
 const s=scenario();
 const id=L.addHomework({studentId:s.studentId,task:'תרגיל גולמי',nodeId:null});
 L.gradeHomework(id,'ok');
 handle().prepare(`UPDATE homework SET grade='redo' WHERE id=?`).run(id);
 handle().exec(`CREATE TRIGGER memory_rollback_raw BEFORE UPDATE ON student_memory_items BEGIN SELECT RAISE(ROLLBACK,'memory rolled back'); END;`);
 const original=console.error;console.error=()=>{};
 try{
  handle().exec('BEGIN');
  assert.throws(()=>W.rememberHomework(id),/rolled back|transaction/);
  assert.equal(handle().isTransaction,false);
 }finally{console.error=original;if(handle().isTransaction)handle().exec('ROLLBACK');handle().exec('DROP TRIGGER memory_rollback_raw');}
});

test('memory rows alone never block deleting a student; lesson history still does',()=>{
 const account=E.createAccount({name:'משפחה למחיקה',phone:null,credential:'del'});
 const kid=E.createStudent({code:'memdel1',name:'למחיקה',accountId:account.id,credential:'del'});
 const p=M.proposeStudentMemory({studentId:kid.id,sourceKind:'chat',sourceRef:'c',text:'פריט שנגזר'});
 I.saveLearnerIntake(kid.id,{grade:'כיתה ח'});W.rememberIntake(kid.id);
 const dupA=handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`);
 const at=new Date().toISOString();
 dupA.run(kid.id,'confirmed','tutor-private','same note here','same note here','tutor','a','confirmed',at,at);
 dupA.run(kid.id,'confirmed','tutor-private','same note here.','same note here','report','report:1:note','confirmed',at,at);
 const {recordConsolidation}=Cons;recordConsolidation(kid.id);
 assert.ok(handle().prepare('SELECT count(*) n FROM student_memory_changes WHERE student_id=?').get(kid.id).n>=1);
 let deleted;
 try{deleted=inTransaction(()=>E.deleteStudentCascade('memdel1'));}catch(err){assert.fail('memory rows blocked deletion: '+err.message);}
 assert.equal(deleted,true);
 assert.equal(handle().prepare('SELECT count(*) n FROM student_memory_items WHERE student_id=?').get(kid.id).n,0);
 assert.equal(handle().prepare('SELECT count(*) n FROM student_memory_changes WHERE student_id=?').get(kid.id).n,0);
 assert.ok(p);
 const s=scenario();
 const code=handle().prepare('SELECT code FROM students_v2 WHERE id=?').get(s.studentId).code;
 I.saveLearnerIntake(s.studentId,{grade:'כיתה ט'});W.rememberIntake(s.studentId);
 const before=items(s.studentId).length;assert.ok(before>0);
 assert.throws(()=>inTransaction(()=>E.deleteStudentCascade(code)),/FOREIGN KEY/);
 assert.equal(items(s.studentId).length,before,'a blocked delete keeps the memory');
});
