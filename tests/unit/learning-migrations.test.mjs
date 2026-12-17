import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {MIGRATIONS} from '../../src/lib/server/migrations/list.ts';
import {migrate} from '../../src/lib/server/migrations/index.ts';

test('native retry counts upgrade installations with either development shape of migration 079',()=>{
 for(const alreadyHasRetryFailures of [false,true]){
  const db=new DatabaseSync(':memory:');
  try{
   const registry=MIGRATIONS.filter(m=>m.version===79||m.version===80);
   db.exec('CREATE TABLE native_lesson_jobs (id INTEGER PRIMARY KEY)');
   migrate(db,registry.slice(0,1));
   db.exec('INSERT INTO native_lesson_jobs (id,lease_expiries) VALUES (1,2)');
   if(alreadyHasRetryFailures){db.exec(registry[1].sql);db.exec('UPDATE native_lesson_jobs SET retry_failures=1');}
   migrate(db,registry);
   migrate(db,registry);
   const job=db.prepare('SELECT lease_expiries,retry_failures FROM native_lesson_jobs').get();
   assert.equal(job.lease_expiries,2);
   assert.equal(job.retry_failures,alreadyHasRetryFailures?1:0);
  }finally{db.close();}
 }
});

test('questionnaire tracking migrations preserve legacy receipts and do not invent a model start',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE booking_questionnaires (result_json TEXT, answers_json TEXT);
   INSERT INTO booking_questionnaires VALUES ('{"source":"fallback","failure":"in-progress"}',NULL);`);
  const registry=MIGRATIONS.filter(m=>m.version===82||m.version===83);
  migrate(db,registry);
  migrate(db,registry);
  const row=db.prepare('SELECT * FROM booking_questionnaires').get();
  assert.equal(row.result_json,'{"source":"fallback","failure":"in-progress"}');
  for(const field of ['fallback_presented_at','generation_started_at','generation_finished_at','generation_failure'])
   assert.equal(row[field],null);
 }finally{db.close();}
});

for(const from of [34,35]) test(`learning migration upgrades schema ${from} without altering existing material or student records`,()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    migrate(db,MIGRATIONS.filter(m=>m.version<=from));
    // Legacy lessons is initialized by db.ts after the versioned migrations.
    db.exec('CREATE TABLE lessons (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE)');
    const now='2026-11-04T00:00:00.000Z';
    db.prepare('INSERT INTO accounts (id,name,credential,created_at) VALUES (1,?,?,?)').run('משפחת בדיקה','synthetic',now);
    db.prepare('INSERT INTO students_v2 (id,code,name,account_id,credential,created_at) VALUES (1,?,?,1,?,?)').run('migration-test','תלמיד בדיקה','synthetic',now);
    db.prepare('INSERT INTO lessons (slug) VALUES (?)').run('migration-test');
    db.prepare(`INSERT INTO lesson_materials (lesson_slug,kind,version,content,origin,published_at,created_at)
      VALUES (?,'plan',1,?,'edited',?,?)`).run('migration-test','{"title":"חומר שפורסם קודם"}',now,now);
    if(from===35) {
      db.prepare('INSERT INTO learning_assignments (lesson_slug,student_id) VALUES (?,1)').run('migration-test');
      db.prepare(`INSERT INTO learning_progress (student_id,lesson_slug,fingerprint,scene_id,attempts,solved,visited,updated_at)
        VALUES (1,?,'old-version','challenge',2,1,1,?)`).run('migration-test',now);
    }
    const material=db.prepare('SELECT * FROM lesson_materials').all();
    const student=db.prepare('SELECT * FROM students_v2').all();
    migrate(db);
    migrate(db); // A restart must not reapply either migration.
    assert.equal(db.prepare('SELECT max(version) AS version FROM schema_version').get().version,Math.max(...MIGRATIONS.map(m=>m.version)));
    assert.deepEqual(db.prepare('SELECT * FROM lesson_materials').all(),material);
    // Later migrations add columns (088: session_version); the records themselves must not change.
    const sameRecords=db.prepare('SELECT * FROM students_v2').all().map(({session_version,...row})=>row);
    assert.deepEqual(sameRecords,student.map(row=>({...row})));
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    if(from===35) {
      assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('learning_progress','learning_events')").get().n,0,'048 drops the dead per-scene progress tables');
      assert.equal(db.prepare('SELECT practice_state FROM learning_assignments').get().practice_state,'assigned');
    }
  }finally{db.close();}
});
