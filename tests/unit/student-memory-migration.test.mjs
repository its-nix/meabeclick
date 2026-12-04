import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {migrate} from '../../src/lib/server/migrations/index.ts';
import {MIGRATIONS} from '../../src/lib/server/migrations/list.ts';

const fresh=()=>new DatabaseSync(join(mkdtempSync(join(tmpdir(),'student-memory-mig-')),'db.sqlite'));
const memoryTables=(db)=>db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'student_memory%' ORDER BY name`).all().map(r=>r.name);

test('review findings and student memory have distinct, ordered migrations',()=>{
 const features=MIGRATIONS.filter(m=>/review_finding_comments|student_memory/.test(m.name));
 assert.deepEqual(features.map(m=>[m.version,m.name]),[[73,'073_review_finding_comments'],[74,'074_student_memory']]);
});

test('074 applies on a database that already has 072 and 073 stamped',()=>{
 const db=fresh();
 migrate(db,MIGRATIONS.filter(m=>m.version<72));
 const at=new Date().toISOString();
 db.prepare('INSERT INTO schema_version(version,applied_at) VALUES (72,?),(73,?)').run(at,at);
 migrate(db);
 assert.deepEqual(memoryTables(db),['student_memory_changes','student_memory_items']);
 assert.deepEqual(db.prepare('SELECT version FROM schema_version WHERE version BETWEEN 72 AND 74 ORDER BY version').all().map(r=>r.version),[72,73,74]);
});

test('073 and 074 both apply when the database starts below 072',()=>{
 const db=fresh();
 migrate(db,MIGRATIONS.filter(m=>m.version<72));
 migrate(db);
 assert.deepEqual(memoryTables(db),['student_memory_changes','student_memory_items']);
 assert.deepEqual(db.prepare('SELECT version FROM schema_version WHERE version BETWEEN 72 AND 74 ORDER BY version').all().map(r=>r.version),[72,73,74]);
 assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_finding_comments'").get());
});

test('073 backfills a database with 074 already applied',()=>{
 const db=fresh();
 migrate(db,MIGRATIONS.filter(m=>m.version!==73));
 const memoryAppliedAt=db.prepare('SELECT applied_at FROM schema_version WHERE version=74').get().applied_at;
 migrate(db);
 assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_finding_comments'").get());
 assert.equal(db.prepare('SELECT applied_at FROM schema_version WHERE version=74').get().applied_at,memoryAppliedAt);
 assert.deepEqual(memoryTables(db),['student_memory_changes','student_memory_items']);
});
