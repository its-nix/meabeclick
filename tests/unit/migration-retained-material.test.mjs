import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {migrate} from '../../src/lib/server/migrations/index.ts';
import {MIGRATIONS} from '../../src/lib/server/migrations/list.ts';
import {CANDIDATE_MIGRATIONS} from '../candidate-migration-lineage.mjs';

test('079 seeds budgets from in-flight states without copying approval attempts',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE native_practice_candidates(id); CREATE TABLE learning_feedback_runs(state,attempts); INSERT INTO learning_feedback_runs VALUES('working',8),('applying',8)");
  db.exec(MIGRATIONS.find(m=>m.version===79).sql);
  assert.deepEqual(db.prepare('SELECT review_attempts,apply_attempts FROM learning_feedback_runs ORDER BY rowid').all().map(Object.values),[[1,0],[0,1]]);
 }finally{db.close();}
});

function beforeUpgrade(lineage) {
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON');
 migrate(db,lineage==='candidate'?CANDIDATE_MIGRATIONS:MIGRATIONS.filter(m=>m.version<=68));
 db.exec(`INSERT INTO accounts(id,name,credential,created_at) VALUES(1,'Synthetic','x','2026-01-01');
 INSERT INTO students_v2(id,code,name,account_id,credential,created_at) VALUES(1,'synthetic','Synthetic',1,'x','2026-01-01');`);
 for(const id of [1,2,3])db.prepare('INSERT INTO bookings_v2(id,student_id,start,end,at) VALUES(?,1,?,?,?)').run(id,`2026-01-0${id}T10:00:00Z`,`2026-01-0${id}T11:00:00Z`,'2026-01-01');
 return db;
}
for(const lineage of ['released-main','candidate'])test(`070 retains exact material JSON only from the authorized booking: ${lineage}`,()=>{
 const db=beforeUpgrade(lineage);
 try{
  const matching={materialId:'shared-id',kind:'homework',docId:'synthetic-correct-doc',version:'v1',objectives:['A']};
  const revoked={materialId:'revoked-id',kind:'games',fileId:'synthetic-revoked-file',version:'v0'};
  const delivery=db.prepare("INSERT INTO lesson_deliveries(booking_id,materials,release_id,status,created_at,updated_at) VALUES(?,?,?,'pending','2026-01-01','2026-01-01')");
  delivery.run(2,JSON.stringify([{...matching,docId:'synthetic-wrong-booking-doc'},{materialId:'other-booking-only',kind:'games'}]),'release-2');
  delivery.run(1,JSON.stringify([matching,revoked,{id:'wrong-key',kind:'homework'}]),'release-1');
  const authorization=db.prepare('INSERT INTO report_material_authorizations(workspace,material_id,booking_id,receipt_release,signature,revoked) VALUES(?,?,?,?,?,?)');
  for(const [workspace,id,booking,revoked]of [['ws','shared-id',1,0],['ws','missing-id',1,0],['ws','other-booking-only',1,0],['ws','revoked-id',1,1],['ws','wrong-key',1,0],['different-ws','shared-id',3,0]])authorization.run(workspace,id,booking,'original-release','original-signature',revoked);
  const decisions=db.prepare('SELECT * FROM report_material_authorizations ORDER BY workspace,material_id').all().map(row=>({...row}));
  const stamps=db.prepare('SELECT * FROM schema_version ORDER BY version').all();
  migrate(db);migrate(db);
  const rows=db.prepare('SELECT * FROM report_material_authorizations ORDER BY workspace,material_id').all();
  assert.deepEqual(rows.map(({material,...decision})=>decision),decisions);
  const material=(id,workspace='ws')=>rows.find(r=>r.material_id===id&&r.workspace===workspace).material;
  assert.equal(material('shared-id'),JSON.stringify(matching));
  assert.equal(material('revoked-id'),JSON.stringify(revoked));
  for(const id of ['missing-id','other-booking-only','wrong-key'])assert.equal(material(id),null,id);
  assert.equal(material('shared-id','different-ws'),null,'a booking without a delivery cannot borrow another booking’s material');
  for(const stamp of stamps)assert.deepEqual(db.prepare('SELECT * FROM schema_version WHERE version=?').get(stamp.version),stamp);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});
for(const lineage of ['released-main','candidate'])test(`071 preserves practice rows and unknown homework authors: ${lineage}`,()=>{
 const db=beforeUpgrade(lineage);
 try{
  const candidate={release_id:'retained-release',booking_id:1,state:'approved',candidate:'{"retained":"exact"}',preparation:'{"unknown":true}',error:null};
  if(lineage==='candidate'){
   assert.equal(db.prepare('PRAGMA table_info(homework)').all().some(r=>r.name==='assigned_by_teacher_id'),false);
   db.prepare('INSERT INTO native_practice_candidates(release_id,booking_id,state,candidate,preparation,error) VALUES(?,?,?,?,?,?)').run(...Object.values(candidate));
  }
  db.prepare("INSERT INTO homework(id,student_id,task,assigned_at) VALUES(1,1,'Retained task','2026-01-01')").run();
  migrate(db);migrate(db);
  assert.equal(db.prepare('PRAGMA table_info(homework)').all().filter(r=>r.name==='assigned_by_teacher_id').length,1);
  assert.deepEqual({...db.prepare('SELECT id,task,assigned_by_teacher_id FROM homework WHERE id=1').get()},{id:1,task:'Retained task',assigned_by_teacher_id:null});
  if(lineage==='candidate')assert.deepEqual({...db.prepare('SELECT * FROM native_practice_candidates WHERE release_id=?').get(candidate.release_id)},{...candidate,lease_until:null,attempts:0,claim_token:null},'079 adds an empty preparation claim');
  else assert.equal(db.prepare('SELECT count(*) n FROM native_practice_candidates').get().n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});
