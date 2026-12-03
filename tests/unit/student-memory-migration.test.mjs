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

test('student memory is migration 074 (072 and 073 belong to other open PRs)',()=>{
 const memory=MIGRATIONS.filter(m=>/student_memory/.test(m.name));
 assert.deepEqual(memory.map(m=>[m.version,m.name]),[[74,'074_student_memory']]);
 assert.ok(!MIGRATIONS.some(m=>m.version===72||m.version===73),'072 and 073 are allocated to other PRs');
});

test('074 applies on a database that already has 072 and 073 stamped',()=>{
 const db=fresh();
 migrate(db,MIGRATIONS.filter(m=>m.version<72));
 const at=new Date().toISOString();
 db.prepare('INSERT INTO schema_version(version,applied_at) VALUES (72,?),(73,?)').run(at,at);
 migrate(db);
 assert.deepEqual(memoryTables(db),['student_memory_changes','student_memory_items']);
 assert.deepEqual(db.prepare('SELECT version FROM schema_version WHERE version>=72 ORDER BY version').all().map(r=>r.version),[72,73,74]);
});

test('074 applies on a database without 072 or 073',()=>{
 const db=fresh();
 migrate(db,MIGRATIONS.filter(m=>m.version<72));
 migrate(db);
 assert.deepEqual(memoryTables(db),['student_memory_changes','student_memory_items']);
 assert.deepEqual(db.prepare('SELECT version FROM schema_version WHERE version>=72 ORDER BY version').all().map(r=>r.version),[74]);
});
