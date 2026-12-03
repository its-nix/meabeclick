import {CANDIDATE_MIGRATIONS} from '../candidate-migration-lineage.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {MIGRATIONS} from '../../src/lib/server/migrations/list.ts';
import {migrate} from '../../src/lib/server/migrations/index.ts';

test('067 backfills uncertain homework holds across restart without changing delivered history',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  migrate(db,MIGRATIONS.filter(m=>m.version<67));
  const now='2026-11-30T00:00:00Z',id='syntheticMigrationDoc';
  db.prepare("INSERT INTO learning_feedback_artifacts(file_id,title,mime_type,kind,source_version,feedback_hash,created_at,updated_at) VALUES(?,?,?,'homework','v1','h1',?,?)").run(id,'Synthetic','application/vnd.google-apps.document',now,now);
  const insert=db.prepare("INSERT INTO learning_feedback_runs(file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,proposal,result,accepted_at,created_at,updated_at) VALUES(?,?,'r1','h1','v1','h1',?,'[]',?,?,?,?,?)");
  for(const [i,state,patches,result,accepted]of [[1,'applying',[{}],null,now],[2,'blocked',[{}],{validation:{status:'revise'}},now],[3,'stale',[{}],null,now],[4,'cancelled',[{}],null,now],[5,'accepted',[{}],{validation:{status:'pass'}},now],[6,'awaiting-review',[{}],null,null],[7,'applying',[],null,now]]){
   insert.run(id,state,String(i),JSON.stringify({patches}),result?JSON.stringify(result):null,accepted,now,now);
  }
  db.prepare('INSERT INTO native_homework_grants(material_id,doc_id,grantee) VALUES(?,?,?)').run('history-material',id,'synthetic@example.test');
  const grants=db.prepare('SELECT * FROM native_homework_grants').all();
  migrate(db);migrate(db);
  assert.deepEqual(db.prepare('SELECT homework_edit_pending FROM learning_feedback_runs ORDER BY id').all().map(r=>r.homework_edit_pending),[1,1,1,1,0,0,0]);
  assert.deepEqual(db.prepare('SELECT * FROM native_homework_grants').all(),grants);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});

for(const lineage of ['candidate','released-main'])test(`069 preserves resolved runtime holds and backfills unknown history: ${lineage}`,async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  migrate(db,MIGRATIONS.filter(m=>m.version<66));
  if(lineage==='candidate')migrate(db,CANDIDATE_MIGRATIONS);
  else{
   const {sql:calendar}=await import('../../src/lib/server/migrations/069_booking_event_calendar.ts');
   // Actual released-main 067 schema/backfill; it deliberately has no strict-hold index.
   const history=`ALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';
ALTER TABLE learning_feedback_runs ADD COLUMN homework_edit_pending INTEGER NOT NULL DEFAULT 0;
UPDATE learning_feedback_runs AS r SET homework_edit_pending=1
 WHERE accepted_at IS NOT NULL AND state NOT IN ('accepted','cancelled')
 AND json_array_length(proposal,'$.patches')>0
 AND EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=r.file_id AND a.kind='homework')
 AND NOT EXISTS(SELECT 1 FROM native_homework_delivery d WHERE d.doc_id=r.file_id)
 AND NOT EXISTS(SELECT 1 FROM learning_feedback_runs n WHERE n.file_id=r.file_id AND n.id>r.id
   AND n.state='accepted' AND json_array_length(n.proposal,'$.patches')>0);`;
   migrate(db,[{version:66,name:'released-calendar',sql:calendar},{version:67,name:'released-history',sql:history}]);
  }
  db.prepare("UPDATE schema_version SET applied_at='2026-11-01T00:00:00Z' WHERE version=67").run();
  const addFile=db.prepare("INSERT INTO learning_feedback_artifacts(file_id,title,mime_type,kind,source_version,feedback_hash,created_at,updated_at) VALUES(?,'Synthetic','application/vnd.google-apps.document','homework','v1','h1','2026-11-01','2026-11-01')");
  const insert=db.prepare("INSERT INTO learning_feedback_runs(file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,proposal,result,accepted_at,created_at,updated_at,homework_edit_pending) VALUES(?,?,'r1','h1','v1','h1',?,'[]',?, ?,? ,?, ?,?)");
  function row(doc,state,key,at,pending,validation){return Number(insert.run(doc,state,key,JSON.stringify({patches:[{}]}),JSON.stringify({validation:{status:validation}}),at,at,at,pending).lastInsertRowid);}
  addFile.run('resolvedRuntimeDoc');
  const cleared=row('resolvedRuntimeDoc','blocked','cleared','2026-11-02T00:00:00Z',0,'revise');
  row('resolvedRuntimeDoc','accepted','reviewed','2026-11-03T00:00:00Z',0,'pass');
  db.prepare("UPDATE learning_feedback_runs SET result=json_set(result,'$.revision','review-r2','$.contentHash','review-h2','$.homeworkReviewedRuns',json(?)) WHERE fingerprint='reviewed'").run(JSON.stringify([{id:cleared,attempt:0}]));
  addFile.run('unresolvedRuntimeDoc');
  const pending=row('unresolvedRuntimeDoc','blocked','pending','2026-11-02T00:00:00Z',1,'revise');
  addFile.run('unknownHistoricalDoc');
  const unknown=row('unknownHistoricalDoc','blocked','unknown','2026-10-30T00:00:00Z',lineage==='candidate'?1:0,'revise');
  row('unknownHistoricalDoc','accepted','unrelated-pass','2026-11-03T00:00:00Z',0,'pass');
  const before=db.prepare('SELECT * FROM schema_version ORDER BY version').all();
  migrate(db);migrate(db);
  const held=id=>db.prepare('SELECT homework_edit_pending FROM learning_feedback_runs WHERE id=?').get(id).homework_edit_pending;
  assert.equal(held(cleared),0,'explicit runtime clearance survives upgrade');
  assert.equal(held(pending),1,'unresolved runtime edit stays held');
  assert.equal(held(unknown),1,'a newer accepted run cannot certify an unknown historical edit');
  for(const stamp of before)assert.deepEqual(db.prepare('SELECT * FROM schema_version WHERE version=?').get(stamp.version),stamp);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});

for(const accepted of ['2026-11-30T23:59:59.999Z','2026-12-01T00:00:00.000Z','2026-12-01T00:00:01.000Z'])test(`069 never treats clock order as legacy review evidence: ${accepted}`,()=>{
 const db=new DatabaseSync(':memory:');
 try{
  migrate(db,MIGRATIONS.filter(m=>m.version<67));
  const doc='clockUnknownDoc';
  db.prepare("INSERT INTO learning_feedback_artifacts(file_id,title,mime_type,kind,source_version,feedback_hash,created_at,updated_at) VALUES(?,'Synthetic','application/vnd.google-apps.document','homework','v1','h1',?,?)").run(doc,accepted,accepted);
  db.prepare("INSERT INTO learning_feedback_runs(file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,proposal,accepted_at,created_at,updated_at) VALUES(?,'cancelled','r1','h1','v1','h1','clock','[]',?, ?,?,?)").run(doc,JSON.stringify({patches:[{}]}),accepted,accepted,accepted);
  // Released-main's weaker 067 leaves cancelled historical edits unheld.
  db.exec("ALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';ALTER TABLE learning_feedback_runs ADD COLUMN homework_edit_pending INTEGER NOT NULL DEFAULT 0;");
  db.prepare("INSERT INTO schema_version(version,applied_at) VALUES(67,'2026-12-01T00:00:00.000Z')").run();
  migrate(db);migrate(db);
  assert.equal(db.prepare('SELECT homework_edit_pending FROM learning_feedback_runs').get().homework_edit_pending,1);
 }finally{db.close();}
});
