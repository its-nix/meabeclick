import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '../../src/lib/server/migrations/index.ts';
import { MIGRATIONS } from '../../src/lib/server/migrations/list.ts';

test('existing accepted and revoked guidance is backfilled as math guidance for generation', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version <= 71));
    db.exec(`
      INSERT INTO learning_feedback_artifacts (file_id,title,mime_type,kind,source_version,feedback_hash,created_at,updated_at)
      VALUES ('synthetic','Synthetic','application/vnd.google-apps.presentation','slides','v1','h1','now','now');
      INSERT INTO learning_feedback_runs (id,file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,created_at,updated_at)
      VALUES (1,'synthetic','accepted','r','h1','v1','h1','f1','[]','now','now'),
             (2,'synthetic','accepted','r','h1','v1','h1','f2','[]','now','now');
      INSERT INTO learning_feedback_policies (id,run_id,guidance,created_at,revoked_at)
      VALUES (3,1,'Active','now',NULL),(4,2,'Revoked','now','yesterday');
    `);
    migrate(db);
    migrate(db);
    const rows = db.prepare('SELECT id,level,scope_key,target,artifact_type,promoted_from,revoked_at FROM learning_feedback_policies ORDER BY id').all();
    assert.deepEqual(rows.map(row => Object.values(row)), [
      [3, 4, 'math', 'generator', 'any', null, null],
      [4, 4, 'math', 'generator', 'any', null, 'yesterday'],
    ]);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});
