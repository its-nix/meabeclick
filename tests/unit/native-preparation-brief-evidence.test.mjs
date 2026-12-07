import{test,after}from'node:test';import assert from'node:assert/strict';import{mkdtempSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join}from'node:path';
const root=mkdtempSync(join(tmpdir(),'native-brief-evidence-'));process.env.DB_PATH=join(root,'db.sqlite');
const E=await import('../../src/lib/server/entities.ts');const{handle}=await import('../../src/lib/server/db.ts');
const P=await import('../../src/lib/server/plans/store.ts');const R=await import('../../src/lib/server/reports/store.ts');
const{addLessonRequest}=await import('../../src/lib/server/requests.ts');
const{preparationBriefForBooking,actionableGoal,nativeAuthoringContext}=await import('../../src/lib/server/native-learning/preparation-brief.ts');
const{tutorAlignment}=await import('../../src/lib/server/native-learning/review-alignment.ts');
after(()=>{handle().close();rmSync(root,{recursive:true,force:true});});

let serial=0;
const template={id:'synthetic-evidence',version:1,prerequisites:[],topics:[{key:'t',title:'Topic',branches:[{key:'b',title:'Branch',skills:[
 {key:'base',title:'Base skill'},{key:'unknown',title:'Unassessed prerequisite'},{key:'next',title:'Next skill',requires:['base','unknown']},
 {key:'ready',title:'Ready skill'},{key:'secret',title:'Hidden skill'}]}]}]};
function fixture({withPlan=true,subject='מתמטיקה'}={}){
 const code='evidence-'+(++serial);const a=E.createAccount({name:'Synthetic',credential:code});
 const s=E.createStudent({code,name:'PRIVATE_NAME',accountId:a.id,credential:code});
 const e=E.upsertEnrollment({studentId:s.id,subject,level:'כיתה י · 4 יחידות',teacherId:null});
 const b=E.reserveBooking({studentId:s.id,enrollmentId:e.id,start:`2029-01-${String(serial).padStart(2,'0')}T10:00:00Z`,end:`2029-01-${String(serial).padStart(2,'0')}T11:30:00Z`,durationMin:90});
 let plan=null,nodes={};
 if(withPlan){plan=P.createPlan({studentId:s.id,enrollmentId:e.id,template,goal:'Bagrut 4 units',examDate:'2029-06-01',focus:'Functions'});for(const n of P.planData(plan).nodes)nodes[n.key]=n.id;}
 return{s,e,b,plan,nodes};
}
function pastBooking(f,day){return E.reserveBooking({studentId:f.s.id,enrollmentId:f.e.id,start:`2020-02-${String(day).padStart(2,'0')}T10:00:00Z`,end:`2020-02-${String(day).padStart(2,'0')}T11:30:00Z`,durationMin:90});}

test('booking request comes from this booking, else the latest request for this enrollment, with who asked kept distinct',()=>{
 const f=fixture({withPlan:false}),other=fixture({withPlan:false});
 let brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.equal(brief.bookingRequest,null);assert.equal(brief.request,undefined,'family text never fills the tutor gate field');
 addLessonRequest({bookingId:other.b,studentId:other.s.id,source:'parent',text:'other student request'});
 const earlier=pastBooking(f,1);addLessonRequest({bookingId:earlier,studentId:f.s.id,source:'student',text:'older request from the student'});
 brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual({text:brief.bookingRequest.text,from:brief.bookingRequest.from,scope:brief.bookingRequest.scope,source:brief.bookingRequest.source},{text:'older request from the student',from:'student',scope:'latest',source:'family-request'});
 addLessonRequest({bookingId:f.b,studentId:f.s.id,source:'parent',text:'Help with quadratic equations before the test'});
 addLessonRequest({bookingId:null,studentId:f.s.id,source:'teacher',text:'newer tutor note'});
 brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.equal(brief.bookingRequest.text,'Help with quadratic equations before the test');assert.equal(brief.bookingRequest.scope,'booking');assert.equal(brief.bookingRequest.from,'parent');
 assert.equal(brief.readiness,'unknown');assert.ok(brief.missing.includes('topic'));assert.equal(brief.version,1);
 assert.doesNotMatch(JSON.stringify(brief),/other student request|PRIVATE_NAME/);
 // A request saved against another subject's booking is not this enrollment's request.
 const g=fixture({withPlan:false});const e2=E.upsertEnrollment({studentId:g.s.id,subject:'אנגלית',level:'כיתה י',teacherId:null});
 const english=E.reserveBooking({studentId:g.s.id,enrollmentId:e2.id,start:'2020-03-01T10:00:00Z',end:'2020-03-01T11:00:00Z',durationMin:45});
 addLessonRequest({bookingId:english,studentId:g.s.id,source:'parent',text:'english essay'});
 assert.equal(preparationBriefForBooking({bookingId:g.b,studentId:g.s.id}).bookingRequest,null);
 const teacherOnly=fixture({withPlan:false});addLessonRequest({bookingId:teacherOnly.b,studentId:teacherOnly.s.id,source:'teacher',text:'tutor wrote this'});
 assert.equal(preparationBriefForBooking({bookingId:teacherOnly.b,studentId:teacherOnly.s.id}).bookingRequest.source,'tutor');
});

test('plan goal and profile goals carry provenance; recommendations and blockers keep gaps and unknowns distinct',()=>{
 const f=fixture();E.updateStudentProfile(f.s.id,{goals:'Pass the 4-unit Bagrut'});
 P.addStatusEvent(f.plan,f.nodes.base,'needs_review');P.addStatusEvent(f.plan,f.nodes.next,'started');P.addStatusEvent(f.plan,f.nodes.ready,'guided');
 P.addStatusEvent(f.plan,f.nodes.secret,'needs_review');P.setVisibility(f.plan,f.nodes.secret,'hidden');
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual(brief.planGoal,{goal:'Bagrut 4 units',examDate:'2029-06-01',focus:'Functions',source:'plan'});
 assert.deepEqual(brief.profileGoals,{text:'Pass the 4-unit Bagrut',source:'tutor'});
 const rec=brief.recommendations.map(r=>[r.skill,r.status,r.source]);
 assert.deepEqual(rec.sort(),[['Base skill','needs_review','plan'],['Ready skill','guided','plan']].sort());
 assert.ok(!brief.recommendations.some(r=>r.skill==='Next skill'),'a skill with unmet prerequisites is not recommended');
 const blockers=brief.prerequisiteBlockers.filter(b=>b.skill==='Next skill').map(b=>[b.requires,b.requiresStatus,b.kind,b.source]);
 assert.deepEqual(blockers.sort(),[['Base skill','needs_review','confirmed-gap','plan'],['Unassessed prerequisite','not_checked','unassessed','plan']].sort());
 assert.doesNotMatch(JSON.stringify(brief),/Hidden skill/);
 assert.equal(brief.readiness,'unknown','plan evidence never claims readiness');
 // Plan of another student/enrollment never leaks in.
 const g=fixture({withPlan:false});assert.equal(preparationBriefForBooking({bookingId:g.b,studentId:g.s.id}).planGoal,null);
 assert.deepEqual(preparationBriefForBooking({bookingId:g.b,studentId:g.s.id}).recommendations,[]);
});

test('reports contribute coverage titles and needs-practice signals, never private notes or comments',()=>{
 const f=fixture();
 for(let i=1;i<=4;i++){
  const past=pastBooking(f,10+i);
  R.fileReport({bookingId:past,note:'PRIVATE_TUTOR_NOTE '+i,entries:i===4?[{nodeId:f.nodes.base,status:'needs_review'},{nodeId:f.nodes.ready,status:'independent'}]:[],coverage:{source:'manual',topics:[{title:'Covered topic '+i,covered:true,comment:'PRIVATE_COMMENT'},{title:'Skipped topic '+i,covered:false,comment:null}]},expectedFiling:0});
 }
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.equal(brief.reports.length,3,'only the last three reports');
 assert.deepEqual(brief.reports[0].coverage,[{title:'Covered topic 4',covered:true},{title:'Skipped topic 4',covered:false}]);
 assert.equal(brief.reports[0].source,'report');
 assert.deepEqual(brief.reports[0].skills.map(s=>[s.skill,s.status,s.needsPractice]).sort(),[['Base skill','needs_review',true],['Ready skill','independent',false]].sort());
 assert.deepEqual(brief.reports.map(r=>r.coverage[0].title),['Covered topic 4','Covered topic 3','Covered topic 2']);
 assert.doesNotMatch(JSON.stringify(brief),/PRIVATE_TUTOR_NOTE|PRIVATE_COMMENT/);
});

test('homework evidence keeps raw grades per skill and only counts submitted or graded work in this enrollment',()=>{
 const f=fixture(),other=fixture(),db=handle();
 const hw=db.prepare('INSERT INTO homework(student_id,task,assigned_at,submitted_at,submitted_by,graded_at,grade,graded_by,node_id,booking_id) VALUES(?,?,?,?,?,?,?,?,?,?)');
 hw.run(f.s.id,'Worksheet on base','2020-01-01','2020-01-02','student','2020-01-03','partial','teacher',f.nodes.base,null);
 hw.run(f.s.id,'Submitted not graded','2020-01-04','2020-01-05','student',null,null,null,f.nodes.ready,null);
 hw.run(f.s.id,'Assigned only','2020-01-06',null,null,null,null,null,f.nodes.next,null);
 hw.run(f.s.id,'Hidden skill homework','2020-01-07','2020-01-08','student','2020-01-09','redo','teacher',f.nodes.secret,null);
 P.setVisibility(f.plan,f.nodes.secret,'hidden');
 hw.run(f.s.id,'Foreign plan node','2020-01-07','2020-01-08','student','2020-01-09','redo','teacher',other.nodes.base,null);
 hw.run(f.s.id,'Booking scoped worksheet','2020-01-10','2020-01-11','student','2020-01-12','ok','teacher',null,f.b);
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 const rows=brief.homework.map(h=>[h.task,h.skill,h.grade,h.submitted,h.source]);
 assert.deepEqual(rows.sort(),[['Booking scoped worksheet',null,'ok',true,'homework'],['Submitted not graded','Ready skill',null,true,'homework'],['Worksheet on base','Base skill','partial',true,'homework']].sort());
});

test('game practice is scoped to this enrollment and carries game provenance',()=>{
 const f=fixture(),db=handle();const e2=E.upsertEnrollment({studentId:f.s.id,subject:'אנגלית',level:'כיתה י',teacherId:null});
 const english=E.reserveBooking({studentId:f.s.id,enrollmentId:e2.id,start:'2020-04-01T10:00:00Z',end:'2020-04-01T11:00:00Z',durationMin:45});
 const ins=db.prepare("INSERT INTO native_results(student_id,booking_id,game_id,round_id,skill_node_id,outcome,attempts,at) VALUES(?,?,?,?,?,?,1,?)");
 ins.run(f.s.id,f.b,'math-game','r1',null,'correct','2020-04-02');ins.run(f.s.id,english,'english-game','r1',null,'incorrect','2020-04-03');
 ins.run(f.s.id,null,'skill-game','r2',String(f.nodes.base),'assisted','2020-04-04');
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual(brief.practice.map(p=>[p.gameId,p.source]).sort(),[['math-game','game'],['skill-game','game']]);
});

test('family-reported intake is injected by a reader and defaults to absent',()=>{
 const f=fixture({withPlan:false});
 assert.equal(preparationBriefForBooking({bookingId:f.b,studentId:f.s.id}).familyReported,null);
 const intake={studentId:f.s.id,grade:'י',bagrutUnits:4,schoolTopics:'functions',difficulties:null,goals:'confidence',upcomingExamDate:null,upcomingExamNote:null,materialLinks:[],updatedAt:null};
 let asked;const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id},{learnerIntake:id=>{asked=id;return intake;}});
 assert.equal(asked,f.s.id);assert.deepEqual(brief.familyReported,{...intake,source:'family-intake'});
 assert.equal(preparationBriefForBooking({bookingId:f.b,studentId:f.s.id},{learnerIntake:()=>({...intake,studentId:f.s.id+1})}).familyReported,null,'an intake for another student is ignored');
 assert.equal(preparationBriefForBooking({bookingId:f.b,studentId:f.s.id},{learnerIntake:()=>{throw Error('down');}}).familyReported,null,'a failing reader never blocks preparation');
});

test('actionableGoal prefers tutor input, then the booking request, plan goal and top recommendation',()=>{
 const base={version:1,subject:null,level:null,durationMin:null,topic:null,readiness:'unknown',missing:[],observations:[]};
 assert.equal(actionableGoal(base),null);
 assert.deepEqual(actionableGoal({...base,recommendations:[{skillId:1,skill:'Fractions',status:'needs_review',source:'plan'}]}),{text:'Fractions',source:'plan'});
 assert.deepEqual(actionableGoal({...base,planGoal:{goal:'Bagrut',examDate:null,focus:'Functions',source:'plan'},recommendations:[{skillId:1,skill:'Fractions',status:'needs_review',source:'plan'}]}),{text:'Functions',source:'plan'});
 assert.deepEqual(actionableGoal({...base,bookingRequest:{text:'Linear equations',from:'parent',at:'x',scope:'booking',source:'family-request'},planGoal:{goal:'Functions',examDate:null,focus:null,source:'plan'}}),{text:'Linear equations',source:'family-request'});
 const tutorBrief={...base,readiness:'tutor-reported',bookingRequest:{text:'Fractions',from:'parent',at:'x',scope:'booking',source:'family-request'}};
 assert.deepEqual(actionableGoal({...tutorBrief,request:'Linear equations'}),{text:'Linear equations',source:'tutor'});
 assert.equal(actionableGoal({...tutorBrief,request:'Tutor goal'}),null);
 assert.deepEqual(actionableGoal({...base,planGoal:{goal:'  ',examDate:null,focus:null,source:'plan'}}),null);
});

test('a blank tutor request pauses preparation even with a verified booking goal',()=>{
 const f=fixture({withPlan:false});
 addLessonRequest({bookingId:f.b,studentId:f.s.id,source:'parent',text:'Fractions'});
 const bookingBrief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.equal(nativeAuthoringContext(bookingBrief)?.requestSource,'family-request');
 const tutorBrief={...bookingBrief,readiness:'tutor-reported',request:'  ',priorKnowledge:'unknown'};
 assert.equal(actionableGoal(tutorBrief),null);
 assert.equal(nativeAuthoringContext(tutorBrief),null);
 assert.equal(tutorAlignment(tutorBrief).goal.status,'unsupported');
});

test('production brief reads the occurrence intake, with reusable intake for legacy bookings', async () => {
 const {saveLearnerIntake,snapshotIntakeForBooking}=await import('../../src/lib/server/booking-intake.ts');
 const f=fixture({withPlan:false});
 const first=saveLearnerIntake(f.s.id,{schoolTopics:'Fractions'});
 snapshotIntakeForBooking(f.b,f.s.id);
 const updated=saveLearnerIntake(f.s.id,{schoolTopics:'Geometry'});
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual(brief.familyReported,{...first,source:'family-intake'});
 const legacy=pastBooking(f,28);
 assert.deepEqual(preparationBriefForBooking({bookingId:legacy,studentId:f.s.id}).familyReported,{...updated,source:'family-intake'});
 assert.equal(brief.familyReported.difficulties,null);
 assert.equal(brief.readiness,'unknown');
});

test('reports use the last filing per skill and include subsequent tutor corrections',()=>{
 const f=fixture(),bookingId=pastBooking(f,25);
 const reportId=R.fileReport({bookingId,note:'first',entries:[{nodeId:f.nodes.base,status:'independent'}]});
 R.fileReport({bookingId,note:'second',entries:[{nodeId:f.nodes.base,status:'guided'}]});
 const event=handle().prepare("SELECT MAX(id) id FROM plan_events WHERE report_id=? AND type='status'").get(reportId);
 P.correctStatusEvent(f.plan,event.id,'not_checked');
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual(brief.reports[0].skills,[{skill:'Base skill',status:'not_checked',needsPractice:null}]);
 assert.deepEqual(preparationBriefForBooking({bookingId,studentId:f.s.id}).reports,[]);
});

test('a booking and a skill from conflicting enrollments cannot supply practice evidence',()=>{
 const f=fixture(),other=fixture(),db=handle();
 db.prepare("INSERT INTO native_results(student_id,booking_id,game_id,round_id,skill_node_id,outcome,attempts,at) VALUES(?,?, 'mixed-game','r1',?,'correct',1,'2020-01-01')").run(f.s.id,f.b,String(other.nodes.base));
 P.addStatusEvent(f.plan,f.nodes.base,'guided');
 P.setVisibility(f.plan,f.nodes.b,'hidden');
 const brief=preparationBriefForBooking({bookingId:f.b,studentId:f.s.id});
 assert.deepEqual(brief.practice,[]);
 assert.deepEqual(brief.observations,[]);
 assert.deepEqual(brief.recommendations,[]);
});
