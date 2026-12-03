import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'native-hw-share-')),'db.sqlite');

process.env.PORTAL_DIR=mkdtempSync(join(tmpdir(),'native-hw-portal-'));
const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const H=await import('../../src/lib/server/native-learning/homework-share.ts');
const {placeHomeworkDoc}=await import('../../src/lib/server/native-learning/homework-placement.ts');
const {homeworkDeliveryPermissions}=await import('../../src/lib/server/central-drive/share.ts');
const {verifyFeedbackFile}=await import('../../src/lib/server/learning-feedback/google.ts');
const W=await import('../../src/lib/learning/workspace.ts');

const docId='homeworkDocAAAA',review='reviewFolderAAA',target='studentFolderAAA';
const owner='operator@example.test',writer='learner@example.test',parent='parent@example.test';
const docType='application/vnd.google-apps.document';
const hash='a'.repeat(64);
let sequence=0;

function fixture(docId='homeworkDocAAAA'){
 const serial=++sequence;
 const account=E.createAccount({name:'Parent',credential:'h'});
 const student=E.createStudent({code:`hw-share-${serial}`,name:'Learner',accountId:account.id,credential:'h'});
 const bookingId=E.reserveBooking({studentId:student.id,start:new Date(Date.UTC(2028,8,serial,10)).toISOString(),end:new Date(Date.UTC(2028,8,serial,11,30)).toISOString(),durationMin:90});
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id});
 const receipt={sourceHash:hash,reviewFolderId:review,slides:{url:'https://docs.google.com/presentation/d/tutorSlidesAAAA/edit'},homework:{id:docId,url:`https://docs.google.com/document/d/${docId}/edit`},activities:[]};
 handle().prepare("UPDATE bookings_v2 SET status='confirmed' WHERE id=?").run(bookingId);
 handle().prepare("UPDATE native_lesson_jobs SET state='review',bundle=? WHERE id=?").run(JSON.stringify(receipt),job.id);
 const records=R.nativeDraftRecords(job,receipt,'Learner');
 const material=records.Materials.find(m=>m.kind==='homework');
 const assignment=records.Assignments.find(a=>a.material_id===material.material_id);
 const sheet={async read(){return {revision:'fixture',grids:Object.fromEntries(Object.entries(records).filter(([k,v])=>Array.isArray(v)).map(([k,v])=>[k,[W.workspaceTables[k].map(W.workspaceHeader),...v.map(row=>W.workspaceTables[k].map(c=>row[c.key]??''))]]))};}};
 const file={id:docId,mimeType:docType,parents:[review],owners:[{emailAddress:owner}],writersCanShare:true,resourceKey:'fixture-key',appProperties:{meaCentralScope:'fixture'}};
 const permissions=[{id:'owner',type:'user',role:'owner',emailAddress:owner},{id:'tutor',type:'user',role:'writer',emailAddress:'tutor@example.test'}];
 const writes=[];
 let failCreate=false,failDelete=false,afterCreate=()=>{},keepPermissionOnDelete=false,inherited=false,value='original worksheet',differentFolders=false;
 const api={scope:'fixture',ownerEmail:owner,
  async json(raw,init){
   const url=new URL(raw),fileId=url.pathname.split('/')[4];
   if([review,target].includes(fileId)){
    assert.equal(init?.method,undefined);
    if(url.pathname.endsWith('/permissions'))return {permissions:structuredClone(inherited?permissions:permissions.slice(0,2))};
    return {id:fileId,mimeType:'application/vnd.google-apps.folder',permissions:differentFolders&&fileId===target?permissions.slice(0,1):permissions.slice(0,2)};
   }
   assert.equal(fileId,docId);
   const body=init?.body?JSON.parse(init.body):null;
   if(init?.method)writes.push({path:url.pathname,query:url.search,method:init.method,body});
   if(!url.pathname.includes('/permissions')){
    if(url.searchParams.has('addParents'))file.parents=[url.searchParams.get('addParents')];
    if(body)Object.assign(file,body);
    return {...file,permissions:structuredClone(permissions)};
   }
   if(init?.method==='POST'){
    const entry={id:body.type==='anyone'?'anyone':`user-${body.emailAddress.replace(/\W/g,'-')}`,...body};
    assert.ok(!permissions.some(p=>p.id===entry.id));
    permissions.push(entry);
    afterCreate();
    if(failCreate){failCreate=false;throw Error('lost_response');}
    return entry;
   }
   if(init?.method==='PATCH'){const p=permissions.find(p=>url.pathname.endsWith('/'+p.id));Object.assign(p,body);return p;}
   return {permissions:structuredClone(permissions)};
  },
  async request(raw,init){
   const url=new URL(raw);assert.equal(url.pathname.split('/')[4],docId);
   assert.equal(init.method,'DELETE');
   if(failDelete){failDelete=false;throw Error('retry_revoke');}
   const i=permissions.findIndex(p=>url.pathname.endsWith('/'+p.id));
   if(i>=0){writes.push({method:'DELETE',path:url.pathname});if(!keepPermissionOnDelete)permissions.splice(i,1);}
   return new Response(null,{status:i<0?404:204});
  },
 };
 handle().prepare("INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES (?,'account',?,?,?)").run(`parent-${serial}`,account.id,parent,new Date().toISOString());
 const acl=homeworkDeliveryPermissions(api);
 const sync=()=>H.syncHomeworkShares({sheet,api:{...acl,async place(t){assert.equal(t.docId,docId);await placeHomeworkDoc(api,t.docId,t.reviewFolderId,target);return target;}}});
 const approve=()=>{Object.assign(material,{review_status:'approved',publication_status:'published',release_id:'rel-1'});assignment.status='assigned';};
 const edit=(text,email)=>{const grant=permissions.find(p=>p.type==='anyone'||p.emailAddress===email);if(!['writer','owner'].includes(grant?.role))return false;value=text;return true;};
 return {job,sheet,student,account,material,assignment,permissions,writes,file,api,approve,sync,edit,get value(){return value;},unlinkAccount(){handle().prepare('DELETE FROM google_identities WHERE subject=?').run(`google-${serial}`);},linkAccount(){handle().prepare("INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES (?,'student',?,?,?)").run(`google-${serial}`,student.id,writer,new Date().toISOString());},onCreate(callback){afterCreate=callback;},inheritedOnDelete(active){keepPermissionOnDelete=active;},inheritGrant(active){inherited=active;},conflictingFolders(){differentFolders=true;},failCreate(){failCreate=true;},failDelete(){failDelete=true;}};
}

test('an approved anonymous editor can edit through the exact unlisted file grant until withdrawal',async()=>{
 const f=fixture();
 assert.equal((await f.sync()).shared,0);
 assert.equal(f.writes.length,0);
 assert.equal(f.edit('signed out'),false);
 f.approve();
 assert.equal((await f.sync()).shared,1);
 assert.deepEqual(f.file.parents,[target]);
 assert.equal(f.file.writersCanShare,false);
 assert.deepEqual(f.writes.find(w=>w.method==='POST').body,{type:'anyone',role:'writer',allowFileDiscovery:false});
 assert.ok(f.writes.every(w=>w.path.split('/')[4]===docId));
 assert.equal(f.edit('signed out'),true);
 assert.equal(f.value,'signed out');
 const student={identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false};
 const parentPreview={...student,identity:{kind:'account',id:f.account.id}};
 assert.equal(H.studentHomeworkLinks(student,f.student.id)[0].forwardable,true);
 assert.equal(new URL(H.studentHomeworkLinks(student,f.student.id)[0].url).searchParams.get('resourcekey'),'fixture-key');
 assert.deepEqual(H.studentHomeworkLinks(parentPreview,f.student.id),[]);
 await assert.rejects(verifyFeedbackFile(f.api,docId,target,owner),/privacy/);
 const writes=f.writes.length;
 assert.equal((await f.sync()).shared,0);
 assert.equal(f.writes.length,writes);
 f.assignment.status='cancelled';
 f.failDelete();
 assert.equal((await f.sync()).failed,1);
 assert.deepEqual(H.studentHomeworkLinks(student,f.student.id),[]);
 assert.equal((await f.sync()).revoked,1);
 assert.equal(f.edit('signed out again'),false);
 assert.ok(f.permissions.some(p=>p.id==='tutor'&&p.role==='writer'));
});

test('lost grant response is reconciled and linking Google replaces public access with distinct named roles',async()=>{
 const f=fixture();f.approve();f.failCreate();
 assert.equal((await f.sync()).failed,1);
 assert.equal((await f.sync()).failed,0);
 assert.equal(f.writes.filter(w=>w.method==='POST').length,1);
 f.linkAccount();
 f.failDelete();
 assert.equal((await f.sync()).failed,1);
 assert.ok(!f.permissions.some(p=>[writer,parent].includes(p.emailAddress)));
 assert.equal((await f.sync()).failed,0);
 assert.deepEqual(f.permissions.filter(p=>[writer,parent].includes(p.emailAddress)).map(p=>[p.emailAddress,p.role]),[[writer,'writer'],[parent,'reader']]);
 assert.equal(f.edit('anonymous'),false);
 assert.equal(f.edit('parent edit',parent),false);
 assert.equal(f.edit('student edit',writer),true);
 assert.ok(!f.permissions.some(p=>p.type==='anyone'));
 const writes=f.writes.length;
 await f.sync();
 assert.equal(f.writes.length,writes);
 f.material.publication_status='retired';
 assert.equal((await f.sync()).revoked,2);
 assert.deepEqual(f.permissions.map(p=>p.id),['owner','tutor']);
});

test('a valid URL on a different file, booking, or student never grants access',async()=>{
 const f=fixture();f.approve();
 const url=f.material.url,student=f.material.student_id,lesson=f.assignment.lesson_id;
 f.material.url='https://docs.google.com/document/d/anotherPrivateDoc/edit';
 assert.equal((await f.sync()).shared,0);
 f.material.url=url;f.assignment.lesson_id='booking-99999';
 assert.equal((await f.sync()).shared,0);
 f.assignment.lesson_id=lesson;f.material.student_id='student-99999';
 assert.equal((await f.sync()).shared,0);
 f.material.student_id=student;f.material.content_sha256='b'.repeat(64);
 assert.equal((await f.sync()).shared,0);
 assert.deepEqual(f.writes,[]);
});


test('moving would change inherited operator access, so the file and permissions are left alone',async()=>{
 const f=fixture();f.approve();f.conflictingFolders();
 const result=await f.sync();
 assert.equal(result.failed,1);
 assert.match(result.problems[0],/homework_folder_access_conflict/);
 assert.deepEqual(f.file.parents,[review]);
 assert.deepEqual(f.writes,[]);
});

test('an untracked anyone grant is reported and never repurposed by the worker',async()=>{
 const f=fixture();f.approve();
 f.permissions.push({id:'unknown-link',type:'anyone',role:'reader',allowFileDiscovery:false});
 const result=await f.sync();
 assert.equal(result.failed,1);
 assert.match(result.problems[0],/privacy/);
 assert.deepEqual(f.writes,[]);
});


test('unlinking the student removes both named grants before granting unlisted writer access',async()=>{
 const f=fixture();f.approve();f.linkAccount();
 assert.equal((await f.sync()).shared,2);
 assert.ok(!f.permissions.some(p=>p.type==='anyone'));
 f.unlinkAccount();
 const result=await f.sync();
 assert.equal(result.revoked,2);assert.equal(result.shared,1);
 assert.ok(!f.permissions.some(p=>[writer,parent].includes(p.emailAddress)));
 assert.equal(f.edit('signed out'),true);
});


test('an approved and active assignment still needs a Sheets release ID',async()=>{
 const f=fixture();f.approve();f.material.release_id='';
 assert.equal((await f.sync()).shared,0);assert.deepEqual(f.writes,[]);
});

test('ambiguous legacy permissions retain an existing operator ACL and block sharing until reconciled',async()=>{
 const f=fixture();f.approve();
 const tutor=f.permissions.find(p=>p.id==='tutor');
 handle().prepare('INSERT INTO native_homework_grants(material_id,doc_id,grantee) VALUES (?,?,?)')
  .run(f.material.material_id,docId,tutor.emailAddress);
 let result=await f.sync();
 assert.match(result.problems[0],/legacy_homework_grant_needs_review/);
 assert.equal(tutor.role,'writer');
 assert.deepEqual(f.writes,[]);
 // An operator independently removed the old grant. A later pass clears the legacy hold.
 f.permissions.splice(f.permissions.indexOf(tutor),1);
 f.file.parents=[target];
 result=await f.sync();assert.equal(result.shared,1);
});

test('a conflicting preexisting parent grant stops the named release before any permission write',async()=>{
 const f=fixture();f.approve();f.linkAccount();
 f.file.parents=[target];
 f.permissions.push({id:'existing-parent',type:'user',role:'writer',emailAddress:parent});
 assert.match((await f.sync()).problems[0],/homework_role_conflict/);
 assert.deepEqual(f.writes,[]);
 assert.ok(!f.permissions.some(p=>p.emailAddress===writer));
});

test('withdrawal during a lost Drive response compensates the pending public grant',async()=>{
 const f=fixture();f.approve();f.failCreate();
 f.onCreate(()=>{f.assignment.status='cancelled';});
 const result=await f.sync();
 assert.equal(result.failed,1);assert.equal(result.revoked,1);
 assert.equal(f.edit('signed out'),false);
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_grants WHERE material_id=?').get(f.material.material_id).n,0);
});

test('unchanged effective permission after DELETE is retained and retried',async()=>{
 const f=fixture();f.approve();await f.sync();
 f.assignment.status='cancelled';f.inheritedOnDelete(true);
 assert.match((await f.sync()).problems[0],/homework_revocation_unverified/);
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_grants WHERE material_id=?').get(f.material.material_id).n,1);
 f.inheritedOnDelete(false);
 assert.equal((await f.sync()).revoked,1);
 assert.equal(f.edit('signed out'),false);
});


test('an inherited permission is reported before attempting to delete it',async()=>{
 const f=fixture();f.approve();await f.sync();
 f.assignment.status='cancelled';f.inheritGrant(true);
 const writes=f.writes.length;
 assert.match((await f.sync()).problems[0],/homework_inherited_grant_needs_review/);
 assert.equal(f.writes.length,writes);
 f.inheritGrant(false);
 assert.equal((await f.sync()).revoked,1);
});

test('withdrawal uses the recorded Drive permission ID after a Google account email changes',async()=>{
 const f=fixture();f.approve();f.linkAccount();await f.sync();
 const studentGrant=f.permissions.find(p=>p.emailAddress===writer);
 studentGrant.emailAddress='renamed@example.test';
 f.assignment.status='cancelled';
 assert.equal((await f.sync()).revoked,2);
 assert.ok(!f.permissions.some(p=>p.id===studentGrant.id));
});

test('an uncertain named grant is held for review, never claimed or deleted automatically',async()=>{
 const f=fixture();f.approve();f.linkAccount();f.failCreate();
 assert.equal((await f.sync()).failed,1);
 assert.match((await f.sync()).problems[0],/homework_named_grant_needs_review/);
 f.assignment.status='cancelled';
 assert.match((await f.sync()).problems[0],/homework_named_grant_needs_review/);
 assert.ok(f.permissions.some(p=>p.emailAddress===writer));
 assert.ok(!f.writes.some(w=>w.method==='DELETE'));
});

/* ---- WP4: a delivered native Doc becomes one homework row (submit, grade, plan evidence) ---- */
const {register}=await import('node:module');
const {fileURLToPath,pathToFileURL}=await import('node:url');
const {dirname}=await import('node:path');
const SERVER_ROOT=pathToFileURL(join(dirname(fileURLToPath(import.meta.url)),'../../src/lib/server')+'/').href;
register(`data:text/javascript,${encodeURIComponent(`
 export async function resolve(specifier,context,nextResolve){
  if(specifier.startsWith('$server/'))return nextResolve(new URL(specifier.slice(8),${JSON.stringify(SERVER_ROOT)}).href,context);
  if(specifier.startsWith('$lib/'))return nextResolve(new URL('../'+specifier.slice(5),${JSON.stringify(SERVER_ROOT)}).href,context);
  return nextResolve(specifier,context);
 }`)}`,import.meta.url);
const S=await import('../../src/lib/server/plans/store.ts');
const L=await import('../../src/lib/server/lessons.ts');
const EV=await import('../../src/lib/server/plans/evidence.ts');
const {PATCH}=await import('../../src/routes/api/portal/[code]/homework/+server.ts');

const planTemplate={id:'demo',version:1,subject:'מתמטיקה',track:'5 יח״ל',reviewed:null,topics:[{key:'calc',title:'חשבון',branches:[{key:'calc.r',title:'כללי גזירה',skills:[
 {key:'calc.r.a',title:'חוקי חזקות',requires:[]},{key:'calc.r.b',title:'כלל המנה',requires:[]}]}]}]};
/** A fixture whose lesson has a plan and an authored bundle: `homework` lists the objective of each homework task. */
function plannedFixture(objectives,homework){
 const f=fixture();
 E.upsertEnrollment({studentId:f.student.id,subject:'מתמטיקה',level:'כיתה יא',teacherId:null});
 const enrollment=E.enrollmentsForStudent(f.student.id)[0];
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(enrollment.id,jobBooking(f.student.id));
 const planId=S.createPlan({studentId:f.student.id,enrollmentId:enrollment.id,template:planTemplate,goal:'ב'});
 const nodes=S.planData(planId).nodes.filter(n=>n.kind==='skill');
 handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.enrollmentId',?,'$.authored',json(?)) WHERE student_id=?`)
  .run(enrollment.id,JSON.stringify({bundle:{objectives,homework:homework.map(objectiveId=>({objectiveId}))}}),f.student.id);
 return {...f,nodes};
}
const hwRows=studentId=>handle().prepare('SELECT * FROM homework WHERE student_id=?').all(studentId);
const jobBooking=studentId=>Number(handle().prepare('SELECT booking_id FROM native_lesson_jobs WHERE student_id=?').get(studentId).booking_id);
const studentAccess=f=>({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false});

test('the first delivery of a Doc creates exactly one homework row; repeated passes never duplicate it',async()=>{
 const f=fixture();
 await f.sync();
 assert.equal(hwRows(f.student.id).length,0,'nothing is delivered before approval');
 f.approve();
 assert.equal((await f.sync()).shared,1);
 const [row,...extra]=hwRows(f.student.id);
 assert.equal(extra.length,0);
 assert.equal(row.task,f.material.title);
 assert.equal(row.booking_id,jobBooking(f.student.id));
 assert.equal(row.node_id,null,'no resolvable skill means NULL, never a guess');
 assert.equal(row.submitted_at,null);
 assert.equal(row.graded_at,null);
 await f.sync();await f.sync();
 assert.equal(hwRows(f.student.id).length,1);
 // The row is keyed on the delivery, and the page can find the Doc through it.
 const link=H.studentHomeworkLinks(studentAccess(f),f.student.id)[0];
 assert.equal(link.homeworkId,row.id);
 assert.deepEqual(H.nativeHomeworkIds(f.student.id),[row.id]);
 // Withdrawn and re-approved: the same row comes back, no second one.
 f.assignment.status='cancelled';await f.sync();
 f.approve();await f.sync();
 assert.equal(hwRows(f.student.id).length,1);
});

test('replacing a graded Doc gives the new Doc its own assignment and retains the old evidence',async()=>{
 const f=fixture();f.approve();await f.sync();
 const [old]=hwRows(f.student.id);
 L.gradeHomework(old.id,'ok');
 const replacement='replacementDocBBB';
 handle().prepare("UPDATE native_lesson_jobs SET bundle=json_set(bundle,'$.homework.id',?) WHERE student_id=?").run(replacement,f.student.id);
 f.material.url='https://docs.google.com/document/d/'+replacement+'/edit';
 f.material.title='Replacement assignment';
 const revoked=[];
 const sync=()=>H.syncHomeworkShares({sheet:f.sheet,api:{
  async place(){return target;},async restrictSharing(){},async ensure(){return {created:false,permissionId:'replacement-grant'};},
  async verifyDelivery(){return null;},async revoke(doc){revoked.push(doc);return true;},
 }});
 assert.equal((await sync()).failed,0);
 assert.deepEqual(revoked,[docId]);
 const [link]=H.studentHomeworkLinks(studentAccess(f),f.student.id);
 assert.notEqual(link.homeworkId,old.id);
 const rows=L.homeworkForStudent(f.student.id);
 assert.deepEqual(H.accessibleHomework(studentAccess(f),f.student.id,rows).map(r=>r.id),[link.homeworkId]);
 const fresh=rows.find(r=>r.id===link.homeworkId);
 assert.equal(fresh.task,'Replacement assignment');assert.equal(fresh.submitted,false);assert.equal(fresh.graded,false);
 assert.equal(rows.find(r=>r.id===old.id).grade,'ok');
 await sync();assert.equal(hwRows(f.student.id).length,2);
});

test('a failed delivery creates no homework row',async()=>{
 const f=fixture();f.approve();f.failCreate();
 assert.equal((await f.sync()).failed,1);
 assert.equal(hwRows(f.student.id).length,0);
 assert.equal((await f.sync()).failed,0);
 assert.equal(hwRows(f.student.id).length,1);
});

test('node_id is the plan skill of the homework objective only when exactly one resolves',async()=>{
 const one=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1','o1']);one.approve();await one.sync();
 assert.equal(hwRows(one.student.id)[0].node_id,one.nodes.find(n=>n.title==='חוקי חזקות').id);
 const mixed=plannedFixture([{id:'o1',title:'חוקי חזקות'},{id:'o2',title:'כלל המנה'}],['o1','o2']);mixed.approve();await mixed.sync();
 assert.equal(hwRows(mixed.student.id)[0].node_id,null,'two objectives in one Doc is not one skill');
 const unknown=plannedFixture([{id:'o1',title:'נושא שאינו בתוכנית'}],['o1']);unknown.approve();await unknown.sync();
 assert.equal(hwRows(unknown.student.id)[0].node_id,null);
});

test('a graded native homework is evidence for its skill, for that student only',async()=>{
 const f=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);f.approve();await f.sync();
 const [row]=hwRows(f.student.id),node=f.nodes.find(n=>n.title==='חוקי חזקות').id;
 assert.deepEqual(EV.evidenceForSkill(f.student.id,node).homework.map(h=>h.grade),[null],'delivered, not yet done');
 L.gradeHomework(row.id,'ok');
 const evidence=EV.evidenceForSkill(f.student.id,node).homework;
 assert.equal(evidence.length,1);
 assert.equal(evidence[0].grade,'ok');
 assert.equal(evidence[0].submitted,true);
 assert.equal(EV.evidenceForSkill(fixture().student.id,node).homework.length,0);
});

test('the existing submit endpoint works for the native row and is scoped to that student',async()=>{
 const mine=fixture(),other=fixture();mine.approve();other.approve();await other.sync();await mine.sync();
 const [row]=hwRows(mine.student.id),[theirs]=hwRows(other.student.id);
 const patch=(f,code,id,submitted)=>PATCH({params:{code},locals:{authenticated:false,family:{kind:'student',id:f.student.id}},
  request:new Request('http://localhost/x',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({id,submitted})})});
 const ok=await patch(mine,mine.student.code,row.id,true);
 assert.equal(ok.status,200);
 assert.deepEqual((await ok.json()).homework.map(h=>[h.id,h.submitted]),[[row.id,true]]);
 const stored=hwRows(mine.student.id)[0];
 assert.ok(stored.submitted_at);assert.equal(stored.submitted_by,'student');
 assert.equal((await patch(mine,mine.student.code,theirs.id,true)).status,404,'another child\'s row is not found through my path');
 assert.equal((await patch(mine,other.student.code,theirs.id,true)).status,401,'another child\'s path is refused');
 assert.equal(hwRows(other.student.id)[0].submitted_at,null);
 assert.equal((await patch(mine,mine.student.code,row.id,false)).status,200,'submission is reversible');
 assert.equal(hwRows(mine.student.id)[0].submitted_at,null);
});

/* ---- review fixes: atomic readiness, enrollment-scoped skill, deliverable-only counts ---- */
const {countableHomework}=await import('../../src/lib/learning/native-homework.ts');

test('a Doc is never ready without its homework row, even if the process dies after the failure',async()=>{
 const f=fixture();f.approve();
 const db=handle();
 db.exec(`CREATE TRIGGER fail_hw_insert BEFORE INSERT ON homework BEGIN SELECT RAISE(ABORT,'hw_insert_crash'); END;
  CREATE TRIGGER fail_unready BEFORE UPDATE OF ready ON native_homework_delivery WHEN old.student_id=${f.student.id} AND old.ready=1 AND new.ready=0 BEGIN SELECT RAISE(ABORT,'cleanup_crash'); END;`);
 try{assert.equal((await f.sync()).failed,1);}
 finally{db.exec('DROP TRIGGER fail_hw_insert;DROP TRIGGER fail_unready;');}
 const state=db.prepare('SELECT ready,homework_id FROM native_homework_delivery WHERE student_id=?').get(f.student.id);
 assert.ok(state.ready===0||state.homework_id!=null,'visible Doc must have a homework row');
 assert.equal(state.ready,0);
 assert.equal((await f.sync()).failed,0);
 const done=db.prepare('SELECT ready,homework_id FROM native_homework_delivery WHERE student_id=?').get(f.student.id);
 assert.equal(done.ready,1);assert.ok(done.homework_id);
 assert.equal(hwRows(f.student.id).length,1);
});

test('a failed readiness write rolls back the inserted homework before retry',async()=>{
 const f=fixture();f.approve();
 const db=handle();
 db.exec(`CREATE TRIGGER fail_ready BEFORE UPDATE OF ready ON native_homework_delivery
  WHEN new.ready=1 AND new.student_id=${f.student.id} BEGIN SELECT RAISE(ABORT,'ready_failed'); END`);
 try {
  assert.equal((await f.sync()).failed,1);
  assert.deepEqual(hwRows(f.student.id),[]);
  assert.deepEqual(H.studentHomeworkLinks(studentAccess(f),f.student.id),[]);
 } finally {db.exec('DROP TRIGGER fail_ready');}
 assert.equal((await f.sync()).failed,0);
 assert.equal(hwRows(f.student.id).length,1);
});

test('the skill comes only from the booking enrollment plan, never from another plan of the student',async()=>{
 const f=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);
 E.upsertEnrollment({studentId:f.student.id,subject:'פיזיקה',level:'כיתה יא',teacherId:null});
 const other=E.enrollmentsForStudent(f.student.id).find(e=>e.subject==='פיזיקה');
 const otherPlan=S.createPlan({studentId:f.student.id,enrollmentId:other.id,template:planTemplate,goal:'ב'});
 const otherNode=S.planData(otherPlan).nodes.find(n=>n.title==='חוקי חזקות').id;
 const mine=f.nodes.find(n=>n.title==='חוקי חזקות').id;
 assert.notEqual(otherNode,mine);
 const mathEnrollment=E.enrollmentsForStudent(f.student.id).find(e=>e.subject==='מתמטיקה').id;
 // The job snapshot lost its enrollment: the booking's enrollment decides.
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_remove(snapshot,'$.enrollmentId') WHERE student_id=?").run(f.student.id);
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(mathEnrollment,jobBooking(f.student.id));
 f.approve();await f.sync();
 assert.equal(hwRows(f.student.id)[0].node_id,mine);
 const stale=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=NULL WHERE id=?').run(jobBooking(stale.student.id));
 stale.approve();await stale.sync();
 assert.equal(hwRows(stale.student.id)[0].node_id,null,'a snapshot alone cannot verify the booking enrollment');
 // No enrollment anywhere: a same-titled skill in some plan of the student is not a match.
 const none=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_remove(snapshot,'$.enrollmentId') WHERE student_id=?").run(none.student.id);
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=NULL WHERE id=?').run(jobBooking(none.student.id));
 none.approve();await none.sync();
 assert.equal(hwRows(none.student.id)[0].node_id,null);
 // An enrollment that is not this student's is not trusted either.
 const foreign=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);
 const victim=plannedFixture([{id:'o1',title:'חוקי חזקות'}],['o1']);
 const victimEnrollment=E.enrollmentsForStudent(victim.student.id)[0].id;
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.enrollmentId',?) WHERE student_id=?").run(victimEnrollment,foreign.student.id);
 foreign.approve();await foreign.sync();
 assert.equal(hwRows(foreign.student.id)[0].node_id,null);
});

test('a withdrawn native Doc leaves the counts but keeps its row for re-approval',async()=>{
 const f=fixture();f.approve();await f.sync();
 const access=studentAccess(f);
 const native=new Set(H.nativeHomeworkIds(f.student.id));
 const [row]=hwRows(f.student.id);
 const written={id:999001,submitted:false,graded:false},list=[{id:row.id,submitted:false,graded:false},written,{id:null,submitted:true,graded:false}];
 const live=()=>new Set(H.studentHomeworkLinks(access,f.student.id).map(l=>l.homeworkId));
 assert.deepEqual(countableHomework(list,native,live()).map(h=>h.id),[row.id,999001,null]);
 f.assignment.status='cancelled';await f.sync();
 assert.deepEqual(H.studentHomeworkLinks(access,f.student.id),[]);
 assert.deepEqual([...H.nativeHomeworkIds(f.student.id)],[row.id],'the row is kept');
 assert.deepEqual(countableHomework(list,native,live()).map(h=>h.id),[999001,null],'an unopenable task is not in the denominator');
 f.approve();await f.sync();
 assert.equal(hwRows(f.student.id).length,1);
 assert.deepEqual(countableHomework(list,native,live()).map(h=>h.id),[row.id,999001,null]);
 // A parent preview with no permitted link cannot open it either.
 const parentPreview={identity:{kind:'account',id:f.account.id},students:[f.student],isSelf:false};
 const deliverable=new Set(H.studentHomeworkLinks(parentPreview,f.student.id).map(l=>l.homeworkId));
 assert.deepEqual(countableHomework(list,native,deliverable).map(h=>h.id),[999001,null]);
});

test('family portal and submission return counts for accessible work and retain grades across withdrawal',async()=>{
 const {GET}=await import('../../src/routes/api/portal/[code]/+server.ts');
 const f=fixture(),params={code:f.student.code};
 const student={family:{kind:'student',id:f.student.id}},parent={family:{kind:'account',id:f.account.id}};
 writeFileSync(join(process.env.PORTAL_DIR,params.code+'.json'),JSON.stringify({name:'Learner',homework:[{task:'legacy'}]}));
 const read=async locals=>{
  const response=await GET({params,locals,url:new URL('http://localhost/x')});
  assert.equal(response.status,200);
  return response.json();
 };
 const submit=(id)=>PATCH({params,locals:student,request:new Request('http://localhost/x',{
  method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({id,submitted:true})})});
 f.approve();await f.sync();
 const [row]=hwRows(f.student.id);
 const published=await read(student);
 assert.deepEqual(published.homework.map(h=>h.id??h.task),['legacy',row.id]);
 assert.equal(published.progress.total,1);
 const preview=await read(parent);
 assert.deepEqual(preview.homework,[{task:'legacy'}]);
 assert.equal(preview.progress.kind,'none');
 L.gradeHomework(row.id,'ok');
 f.assignment.status='cancelled';await f.sync();
 assert.equal((await submit(row.id)).status,404);
 assert.deepEqual((await read(student)).homework,[{task:'legacy'}]);
 const written=L.addHomework({studentId:f.student.id,task:'Written'});
 const response=await submit(written);
 assert.equal(response.status,200);
 const update=await response.json();
 assert.deepEqual(update.homework.map(h=>h.id),[written]);
 assert.deepEqual([update.progress.done,update.progress.total],[1,1]);
 f.approve();await f.sync();
 const restored=await read(student);
 assert.equal(restored.homework.some(h=>h.task==='legacy'),true);
 assert.equal(restored.homework.find(h=>h.id===row.id).grade,'ok');
 assert.deepEqual([restored.progress.done,restored.progress.total],[2,2]);
 f.assignment.status='cancelled';await f.sync();
 assert.deepEqual((await read(student)).homework.map(h=>h.task),['legacy','Written']);
 const migrated=L.addHomework({studentId:f.student.id,task:'legacy'});
 assert.deepEqual((await read(student)).homework.filter(h=>h.task==='legacy').map(h=>h.id),[migrated]);
 L.deleteHomework(migrated);
 assert.deepEqual((await read(student)).homework.map(h=>h.task),['Written']);
 L.deleteHomework(written);
 assert.deepEqual((await read(student)).homework,[]);
});

test('upgrading preserves table authority after an old deletion even after the remaining task is removed', async () => {
 const {GET}=await import('../../src/routes/api/portal/[code]/+server.ts');
 const {migrate}=await import('../../src/lib/server/migrations/index.ts');
 const f=fixture(), db=handle(), params={code:f.student.code};
 writeFileSync(join(process.env.PORTAL_DIR,params.code+'.json'),JSON.stringify({name:'Learner',homework:[{task:'Old assignment'}]}));
 // Recreate the pre-upgrade schema and a deletion before tombstones existed.
 db.exec('DROP TABLE homework_portal_authority; DELETE FROM schema_version WHERE version=64');
 const old=L.addHomework({studentId:f.student.id,task:'Old assignment'});
 const remaining=L.addHomework({studentId:f.student.id,task:'Remaining assignment'});
 db.prepare('DELETE FROM homework WHERE id=?').run(old);
 migrate(db);
 async function tasks(){
  const response=await GET({params,locals:{family:{kind:'student',id:f.student.id}},url:new URL('http://localhost/x')});
  assert.equal(response.status,200);
  return (await response.json()).homework.map(row=>row.task);
 }
 assert.deepEqual(await tasks(),['Remaining assignment']);
 L.deleteHomework(remaining);
 assert.deepEqual(await tasks(),[]);
});


test('report-assigned named homework is excluded from feedback even while its job remains review',async t=>{
 const {registeredSources}=await import('../../src/lib/server/learning-feedback/worker.ts');
 const F=await import('../../src/lib/server/learning-feedback/store.ts');
 const {fileReport,reportForBooking}=await import('../../src/lib/server/reports/store.ts');
 const {visualDeckFixture}=await import('../visual-deck-fixture.mjs');
 const previousDataDir=process.env.DATA_DIR;
 process.env.DATA_DIR=mkdtempSync(join(tmpdir(),'feedback-report-assigned-'));
 try{
  const docId='reportAssignedDocAAAA',f=fixture(docId);f.linkAccount();
  const db=handle(),bookingId=jobBooking(f.student.id);
  const job=db.prepare('SELECT id,snapshot FROM native_lesson_jobs WHERE booking_id=?').get(bookingId);
  db.prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify({...JSON.parse(job.snapshot),authored:{bundle:visualDeckFixture(),version:hash,model:'fixture'}}),job.id);
  const discoveryApi={scope:'fixture',ownerEmail:owner,async request(){throw Error('unexpected write');},async json(raw,init){
   assert.equal(init,undefined);const url=new URL(raw);
   if(url.hostname==='www.googleapis.com')return{id:'syntheticIndexAAAA',mimeType:'application/vnd.google-apps.spreadsheet',parents:['workspaceParentAAAA'],version:'1',owners:[{emailAddress:owner}],permissions:[{type:'user'}],appProperties:{meaCentralScope:'fixture'}};
   if(url.pathname.endsWith('/values:batchGet')){const {grids}=await f.sheet.read();return{valueRanges:url.searchParams.getAll('ranges').map(range=>({range,values:grids[range.match(/Native (\w+)/)[1]]}))};}
   return{sheets:['Materials','Assignments'].map(name=>({properties:{title:'Native '+name}}))};
  }};
  const discover=()=>registeredSources({indexId:'syntheticIndexAAAA'},discoveryApi);
  const source=(await discover()).find(source=>source.fileId===docId);
  assert.ok(source,'the private draft was discoverable before report delivery');
  F.registerFeedbackArtifact({fileId:docId,title:'Synthetic homework',kind:'homework',mimeType:docType,bookingId,sourceVersion:hash});
  F.ingestFeedbackComments(docId,[{id:'synthetic-comment',content:'Clarify this wording'}]);
  const queued=F.queueFeedbackReview(docId,'native-revision',hash),claim=F.claimFeedbackReview({id:queued.id});
  const run=F.completeFeedbackReview({id:claim.id,attempt:claim.attempts,proposal:{summary:'Synthetic wording review',patches:[{targetId:'paragraph',oldText:'original',newText:'clarified'}]},validation:{status:'pass'}});
  db.prepare("UPDATE bookings_v2 SET start='2020-01-01T10:00:00Z',end='2020-01-01T11:30:00Z' WHERE id=?").run(bookingId);
  fileReport({bookingId,note:'Synthetic taught topic',entries:[],expectedFiling:0,coverage:{source:'manual',topics:[{title:'Synthetic taught topic',covered:true,comment:null}]}});
  assert.ok(reportForBooking(bookingId));
  // These are the exact register transitions made by report delivery before its share sync.
  f.approve();assert.equal((await f.sync()).shared,2);
  assert.equal(db.prepare('SELECT state FROM native_lesson_jobs WHERE id=?').get(job.id).state,'review');
  const delivery=db.prepare('SELECT ready,access_mode FROM native_homework_delivery WHERE material_id=?').get(f.material.material_id);
  assert.deepEqual({...delivery},{ready:1,access_mode:'named'});
  assert.ok(f.permissions.some(p=>p.emailAddress===writer&&p.role==='writer'));
  assert.ok(f.permissions.every(p=>['user','group'].includes(p.type)));
  // Named student ACLs pass privacy validation; delivery/assignment is a separate fence.
  await verifyFeedbackFile(f.api,docId,target,owner);
  const before=f.value,writes=f.writes.length;
  await t.test('registration excludes the delivered Doc',async()=>{assert.ok(!(await discover()).some(source=>source.fileId===docId),'report-delivered Doc must not be recollected');});
  await t.test('previously discovered review cannot apply after delivery',()=>{
   assert.throws(()=>F.beginFeedbackApply({id:run.id,sourceRevision:run.sourceRevision,contentHash:run.contentHash}),/feedback_assigned_material/,'an already discovered review cannot apply after report delivery');
   assert.equal(F.getFeedbackReview(run.id).acceptedAt,null);
  });
  assert.equal(f.value,before);assert.equal(f.writes.length,writes);
  await t.test('replacement cannot reopen the previously assigned document',async()=>{
   assert.ok(db.prepare('SELECT 1 FROM native_homework_documents WHERE doc_id=?').get(docId));
   db.prepare("UPDATE native_homework_delivery SET doc_id='replacementDocAAAA' WHERE material_id=?").run(f.material.material_id);
   db.prepare('DELETE FROM native_homework_grants WHERE doc_id=?').run(docId);
   assert.ok(!(await discover()).some(source=>source.fileId===docId));
   assert.throws(()=>F.beginFeedbackApply({id:run.id,sourceRevision:run.sourceRevision,contentHash:run.contentHash}),/feedback_assigned_material/);
   assert.equal(f.value,before);assert.equal(f.writes.length,writes);
  });
 }finally{if(previousDataDir===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previousDataDir;}
});

test('an active correction holds homework delivery and a delivered worksheet stays protected after withdrawal',async()=>{
 const S=await import('../../src/lib/server/learning-feedback/store.ts');
 const {assertEditableBookingMaterial}=await import('../../src/lib/server/learning-feedback/worker.ts');
 const fileId='protectedHomeworkBBBB', f=fixture(fileId);
 const draft=async()=>assertEditableBookingMaterial((await f.sheet.read()).grids,f.job.id,'homework',fileId);
 await draft();
 S.registerFeedbackArtifact({fileId,title:'Synthetic homework',kind:'homework',mimeType:docType,bookingId:f.job.bookingId,sourceVersion:hash});
 S.ingestFeedbackComments(fileId,[{id:'comment1',content:'Clarify the wording'}]);
 function proposal(revision){
  const r=S.queueFeedbackReview(fileId,revision,hash),work=S.claimFeedbackReview({id:r.id});
  S.completeFeedbackReview({id:r.id,attempt:work.attempts,proposal:{scope:'artifact',patches:[{targetId:'line',oldText:'read',newText:'review'}],summary:'Wording'},validation:{status:'pass'}});
  return ()=>S.beginFeedbackApply({id:r.id,sourceRevision:revision,contentHash:hash});
 }
 const apply=proposal('r1'),first=apply();
 f.approve();f.linkAccount();
 await assert.rejects(draft,/feedback_assigned_material/);
 assert.equal((await f.sync()).shared,0);
 assert.equal(f.writes.length,0);
 S.failFeedbackReview({id:first.id,attempt:first.attempts,code:'feedback_validation'});
 assert.equal((await f.sync()).shared,0);
 S.ingestFeedbackComments(fileId,[{id:'comment1',content:'Clarify the updated wording too'}]);
 const replacement=proposal('r2');
 assert.equal((await f.sync()).shared,0);
 assert.equal(f.writes.length,0);
 Object.assign(f.material,{review_status:'review',publication_status:'draft',release_id:''});
 f.assignment.status='draft';
 await draft();
 const retry=replacement(), pending=S.pendingHomeworkReviews(fileId);
 assert.deepEqual(pending.map(r=>r.id),[first.id,retry.id]);
 S.finishFeedbackApply({id:retry.id,attempt:retry.attempts,reviewedHomework:pending,result:{validation:{status:'pass'}}});
 f.approve();
 assert.equal((await f.sync()).shared,2);
 assert.equal(f.edit('student answer',writer),true);
 const next=proposal('r3');
 assert.throws(next,/feedback_assigned_material/);
 f.assignment.status='cancelled';await f.sync();
 assert.ok(H.homeworkDeliveryStarted(fileId));
 assert.throws(next,/feedback_assigned_material/);
 assert.equal(f.value,'student answer');
});
