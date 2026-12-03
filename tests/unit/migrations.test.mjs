import {CANDIDATE_MIGRATIONS} from '../candidate-migration-lineage.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../../src/lib/server/migrations/index.ts';
import { MIGRATIONS } from '../../src/lib/server/migrations/list.ts';

// Derived from the registry rather than written as a literal: these two
// assertions used to hard-code "1", so adding a migration failed them for
// no reason other than that a migration had been added. The property worth
// holding is that migrate() applies every registered migration exactly once.
const LATEST = Math.max(...MIGRATIONS.map(m => m.version));

async function freshDb() {
  const dir = await mkdtemp(join(tmpdir(), 'mig-'));
  return new DatabaseSync(join(dir, 'test.db'));
}

test('migrate creates the entity tables and records the version', async () => {
  const db = await freshDb();
  migrate(db);

  const tables = db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`
  ).all().map(r => r.name);

  for (const t of ['accounts', 'enrollments', 'homework', 'payments', 'teachers', 'access_credentials', 'native_results']) {
    assert.ok(tables.includes(t), `expected table ${t}, got ${tables.join(', ')}`);
  }
  assert.ok(!tables.includes('join_codes'), 'join_codes is retired by 045');
  for (const gone of ['results', 'results_v2', 'game_skills', 'game_filler', 'lesson_game_assignments', 'lesson_game_revisions']) {
    assert.ok(!tables.includes(gone), `${gone} is retired by 047`);
  }
  assert.equal(db.prepare(`SELECT MAX(version) AS v FROM schema_version`).get().v, LATEST);
});

test('migrate is idempotent', async () => {
  const db = await freshDb();
  migrate(db);
  migrate(db);
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS c FROM schema_version`).get().c,
    MIGRATIONS.length,
  );
});

test('a database already at 062 gains the missing manual-payment columns on boot', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version <= 62 && m.version !== 60));
    const columns = table => db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name);
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v, 62);
    assert.ok(!columns('payments').includes('paid_method'));
    assert.ok(!columns('payment_events').includes('note'));

    migrate(db);
    for (const field of ['paid_method', 'manual_added_at', 'manual_added_as']) {
      assert.ok(columns('payments').includes(field), field);
    }
    assert.ok(columns('payment_events').includes('note'));
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_version WHERE version = 60').get().n, 1);
    migrate(db);
  } finally {
    db.close();
  }
});

test('002 backfills a legacy student into an account, student and enrollment', async () => {
  const db = await freshDb();

  // The pre-migration shape: db.ts creates this table on every boot, so on a
  // real deployment it is already populated when 002 runs. 002 re-creates it
  // IF NOT EXISTS for the fresh-database case, which is why this test can
  // write the rows before migrating at all.
  db.exec(`
    CREATE TABLE students (
      code TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT, level TEXT,
      student_pin TEXT NOT NULL, parent_pin TEXT NOT NULL,
      phone TEXT, password TEXT, created_at TEXT NOT NULL
    );
    INSERT INTO students VALUES
      ('noga', 'נוגה', 'מתמטיקה', 'כיתה יב', '1234', '5678', '0501111111', 'pw', '2026-04-07T10:00:00Z'),
      ('nikol', 'ניקול ב', '', NULL, '2222', '3333', NULL, NULL, '2026-05-01T10:00:00Z');
  `);

  migrate(db);

  const account = db.prepare(`SELECT * FROM accounts WHERE legacy_code = 'noga'`).get();
  assert.ok(account, 'the legacy student did not become an account');
  assert.equal(account.name, 'נוגה');
  assert.equal(account.phone, '0501111111');
  assert.equal(account.email, null, 'a backfilled account has no email until the family books again');
  assert.equal(account.is_self, 0);

  const student = db.prepare(`SELECT * FROM students_v2 WHERE code = 'noga'`).get();
  assert.equal(student.account_id, account.id);
  assert.equal(student.name, 'נוגה');

  const enrollment = db.prepare(`SELECT * FROM enrollments WHERE student_id = ?`).get(student.id);
  assert.equal(enrollment.subject, 'מתמטיקה');
  assert.equal(enrollment.level, 'כיתה יב');
  assert.ok(enrollment.teacher_id, 'the enrollment should carry the seeded tutor');

  // A legacy row with no subject gets an account and a student but no
  // enrollment named ''.
  const blank = db.prepare(`SELECT * FROM students_v2 WHERE code = 'nikol'`).get();
  assert.ok(blank, 'a subject-less legacy student should still migrate');
  assert.equal(
    db.prepare(`SELECT COUNT(*) AS c FROM enrollments WHERE student_id = ?`).get(blank.id).c,
    0,
  );
});

test('a failing 002 leaves no half-backfilled database behind', async () => {
  const db = await freshDb();
  db.exec(`
    CREATE TABLE students (
      code TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT, level TEXT,
      student_pin TEXT NOT NULL, parent_pin TEXT NOT NULL,
      phone TEXT, password TEXT, created_at TEXT NOT NULL
    );
    INSERT INTO students VALUES
      ('noga', 'נוגה', 'מתמטיקה', 'כיתה יב', '1234', '5678', NULL, 'pw', '2026-04-07T10:00:00Z');
  `);

  // Collide on idx_join_codes_student, the LAST statement in 002 — so the
  // columns, the tables, the tutor seed and the whole backfill have already
  // succeeded inside the transaction when the failure hits. This is the
  // state an operator would actually be left holding, and a half-migrated
  // family model is far worse than an unmigrated one.
  db.exec(`CREATE TABLE idx_join_codes_student (bogus TEXT)`);
  assert.throws(() => migrate(db));

  // 001 committed in its own transaction and stays; 002 must be entirely gone.
  assert.equal(db.prepare(`SELECT MAX(version) AS v FROM schema_version`).get().v, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM accounts`).get().c, 0,
    'a rolled-back 002 left accounts behind');
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM students_v2`).get().c, 0);
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM teachers`).get().c, 0,
    'a rolled-back 002 left the tutor seed behind');

  // And the added columns rolled back with it, which is what makes a later
  // retry of 002 (once the operator clears the collision) possible at all.
  const cols = db.prepare(`PRAGMA table_info(accounts)`).all().map(c => c.name);
  assert.ok(!cols.includes('email'), 'the email column survived a rolled-back migration');
  assert.ok(!cols.includes('legacy_code'));
});

test('a failing migration rolls back the statements that already succeeded', async () => {
  const db = await freshDb();
  // Collide on `payments`, near the END of 001 — so teachers, accounts and
  // students_v2 have already been created inside the transaction when the
  // failure hits. Colliding on the FIRST table would prove nothing: nothing
  // would have succeeded yet, and this would pass even with the
  // BEGIN/COMMIT/ROLLBACK removed from migrate() entirely.
  db.exec(`CREATE TABLE payments (bogus TEXT)`);
  assert.throws(() => migrate(db));

  const tables = db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table'`
  ).all().map(r => r.name);

  assert.ok(!tables.includes('teachers'),    'teachers survived a rolled-back migration');
  assert.ok(!tables.includes('accounts'),    'accounts survived a rolled-back migration');
  assert.ok(!tables.includes('students_v2'), 'students_v2 survived a rolled-back migration');
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM schema_version`).get().c, 0);
});

test('003 allows a triple lesson and a void status', async () => {
  const db = await freshDb();
  migrate(db);

  db.exec(`
    INSERT INTO accounts (name, phone, credential, is_self, created_at)
      VALUES ('משפחה', NULL, 'x', 0, '2026-09-01T00:00:00Z');
    INSERT INTO students_v2 (code, name, emoji, account_id, progress, progress_note, credential, created_at)
      VALUES ('kid', 'ילד', '🎓', 1, 0, NULL, 'x', '2026-09-01T00:00:00Z');
  `);

  const insert = (kind, status) => db.prepare(`
    INSERT INTO payments (account_id, student_id, booking_id, date, kind, amount_agorot, status, note)
    VALUES (1, 1, NULL, '2026-09-01', ?, 30000, ?, NULL)
  `).run(kind, status);

  // The whole reason for this migration: a 135-minute lesson was
  // unrecordable, and a cancelled lesson had no way to stop being a debt.
  assert.doesNotThrow(() => insert('triple', 'owed'));
  assert.doesNotThrow(() => insert('double', 'void'));

  assert.throws(() => insert('quadruple', 'owed'), /CHECK|constraint/i);
  assert.throws(() => insert('single', 'refunded'), /CHECK|constraint/i);
});

/** Brings a fresh database up to a chosen version WITHOUT running the rest
 *  of the registry — the same statements and the same schema_version stamps
 *  the runner writes. This exists so a migration can be tested against the
 *  schema it will actually meet in production, rather than against one its
 *  own successor has already rebuilt. */
function migrateUpTo(db, version) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version    INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
  for (const m of MIGRATIONS.filter(m => m.version <= version).sort((a, b) => a.version - b.version)) {
    db.exec(m.sql);
    db.prepare(`INSERT INTO schema_version (version, applied_at) VALUES (?, ?)`)
      .run(m.version, new Date().toISOString());
  }
}

test('003 preserves existing payment rows exactly', async () => {
  const db = await freshDb();

  // Stop at 002 deliberately. Calling migrate() here would apply 003 too,
  // and any row inserted afterwards would land in the ALREADY-rebuilt
  // table — so the INSERT ... SELECT copy, the one statement on this branch
  // that touches the tutor's real money, would never run against a row at
  // all. This is the production shape: a database carrying 001-era payments
  // that 003 is about to rebuild underneath.
  migrateUpTo(db, 2);

  db.exec(`
    INSERT INTO accounts (name, phone, credential, is_self, created_at)
      VALUES ('משפחה', NULL, 'x', 0, '2026-09-01T00:00:00Z');
    INSERT INTO students_v2 (code, name, emoji, account_id, progress, progress_note, credential, created_at)
      VALUES ('kid', 'ילד', '🎓', 1, 0, NULL, 'x', '2026-09-01T00:00:00Z');
    INSERT INTO payments (account_id, student_id, booking_id, date, kind, amount_agorot, status, note)
      VALUES (1, 1, NULL, '2026-08-12', 'double', 21500, 'paid', 'bit');
  `);
  const before = db.prepare(`SELECT * FROM payments`).get();

  // Now 003 runs, and its INSERT ... SELECT has to carry that row across.
  migrate(db);
  assert.equal(db.prepare(`SELECT MAX(version) AS v FROM schema_version`).get().v, LATEST);

  const rows = db.prepare(`SELECT * FROM payments`).all();
  assert.equal(rows.length, 1, 'the rebuild lost or duplicated a payment row');

  // Column by column, not a spot check: the copy lists its columns
  // positionally, so a mismatched list would shift every value one place
  // left and still leave a plausible-looking row behind.
  const {
    claimed_at, claim_note, paid_source, paid_reference, paid_at,
    paid_method, manual_added_at, manual_added_as, ...original
  } = rows[0];
  assert.deepEqual([claimed_at, claim_note, paid_source, paid_reference], [null, null, null, null], '051 columns start empty');
  assert.equal(paid_at, null, '054 column starts empty');
  assert.deepEqual([paid_method, manual_added_at, manual_added_as], [null, null, null], '060 columns start empty');
  assert.deepEqual({ ...original }, { ...before }, 'a value changed across the table rebuild');
  assert.equal(rows[0].id, before.id, 'the id must survive — charges point at it');
  assert.equal(rows[0].amount_agorot, 21500);
  assert.equal(rows[0].kind, 'double');
  assert.equal(rows[0].status, 'paid');
  assert.equal(rows[0].note, 'bit');
  assert.equal(rows[0].student_id, 1);
  assert.equal(rows[0].account_id, 1);
  assert.equal(rows[0].date, '2026-08-12');
  assert.equal(rows[0].booking_id, null);

  // And re-running the whole registry must not disturb what 003 moved.
  migrate(db);
  assert.deepEqual(db.prepare(`SELECT * FROM payments`).all(), rows);
});

function versions(db) {
  return db.prepare(`SELECT version FROM schema_version ORDER BY version`).all().map(r => r.version);
}

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
}

/** True once PR #58's migration 030 is in this tree. The merge-order tests
 *  below do not assume either answer: they build the "before 30" registry
 *  by filtering, and they expect `heard_from_detail` only when that
 *  version is actually registered. */
const has30 = () => MIGRATIONS.some(m => m.version === 30);

test('migration versions are unique and game_filler is 31', () => {
  const nums = MIGRATIONS.map(m => m.version);
  assert.equal(new Set(nums).size, nums.length);
  const filler = MIGRATIONS.find(m => m.name === '031_game_filler');
  assert.equal(filler.version, 31);
  assert.doesNotMatch(filler.sql, /bookings_v2|marketing_events|heard_from/);
});

test('a duplicated version is refused before any statement runs', async () => {
  const db = await freshDb();
  const dup = { version: 31, name: '031_other', sql: 'CREATE TABLE should_not_exist (id INTEGER);' };
  assert.throws(
    () => migrate(db, [...MIGRATIONS, dup]),
    /migration version 31 is registered twice \(031_game_filler and 031_other\)/,
  );
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'should_not_exist'`).get(), undefined);
  assert.equal(db.prepare(`SELECT name FROM sqlite_master WHERE name = 'schema_version'`).get(), undefined);
});

test('version 31 applies when 30 is absent, and a later 30 still applies', async () => {
  const db = await freshDb();
  // This PR merged first. Filtering is what makes the same setup true
  // after 030 has landed in MIGRATIONS: the stand-in copy of that
  // migration is not re-added here, so the version cannot be registered twice.
  const before30 = MIGRATIONS.filter(m => m.version !== 30);
  migrate(db, before30);
  assert.equal(versions(db).includes(30), false);
  assert.equal(versions(db).includes(31), true);
  assert.equal(hasColumn(db, 'bookings_v2', 'heard_from_detail'), false);

  // The shipped list, reversed on purpose: pending() sorts by version,
  // not by array order. When 030 is registered this fills the gap under
  // an already-stamped 31. When it is not, nothing is pending.
  const shipped = [...MIGRATIONS].reverse();
  migrate(db, shipped);
  assert.equal(versions(db).includes(30), has30());
  assert.equal(versions(db).includes(31), true);
  assert.equal(hasColumn(db, 'bookings_v2', 'heard_from_detail'), has30());
  const applied = versions(db).length;
  migrate(db, shipped);
  assert.equal(versions(db).length, applied, 'a second run applies nothing');
});

test('version 31 still applies when every lower version is already recorded', async () => {
  const db = await freshDb();
  // PR #58 merged first, once 030 is in the registry: 30 is stamped and
  // 31 is not. Before that merge the same filter is every version except 31.
  migrate(db, MIGRATIONS.filter(m => m.version !== 31));
  assert.equal(versions(db).includes(30), has30());
  assert.equal(versions(db).includes(31), false);
  assert.equal(hasColumn(db, 'bookings_v2', 'heard_from_detail'), has30());

  migrate(db, [...MIGRATIONS].reverse());
  assert.equal(versions(db).includes(31), true);
  assert.equal(hasColumn(db, 'bookings_v2', 'heard_from_detail'), has30());
});

test('003 leaves the foreign keys biting after the table rebuild', async () => {
  const db = await freshDb();
  db.exec(`PRAGMA foreign_keys = ON`);
  migrate(db);

  // The rebuild drops and renames a table while foreign_keys is on, against
  // SQLite's documented procedure. It is safe only because nothing
  // references payments — this asserts the table's OWN keys survived.
  assert.throws(() => db.prepare(`
    INSERT INTO payments (account_id, student_id, booking_id, date, kind, amount_agorot, status, note)
    VALUES (999, 999, NULL, '2026-09-01', 'single', 12000, 'owed', NULL)
  `).run(), /FOREIGN KEY|constraint/i);
});

test('047 removes the classic game system and keeps the homework it touched', async () => {
  const db = await freshDb();
  migrate(db, MIGRATIONS.filter(m => m.version <= 46));
  assert.equal(versions(db).includes(47), false);

  // Sample rows in every table 047 drops, and a homework task that named a
  // classic game. Parents are not seeded: the rows only have to exist.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
    INSERT INTO accounts (id, name, credential, created_at) VALUES (1, 'family', 'x', '2026-01-01');
    INSERT INTO students_v2 (id, code, name, account_id, credential, created_at) VALUES (1, 'noga', 'Noga', 1, 'x', '2026-01-01');
    INSERT INTO results_v2 (student_id, at, data_id, template, score, total) VALUES (1, '2026-01-02', 'noga-quiz', 'quiz', 8, 10);
    INSERT INTO results (student, at, data_id, template, score, total) VALUES ('unknown', '2026-01-02', 'x-quiz', 'quiz', 1, 2);
    INSERT INTO game_skills (student_id, data_id, node_id, at) VALUES (1, 'noga-quiz', 5, '2026-01-02');
    INSERT INTO game_filler (id, body) VALUES ('example-a', '{}');
    INSERT INTO lesson_game_assignments (id, lesson_id, student_id, template, title, status, draft_body, created_at, updated_at)
      VALUES ('a1', 1, 1, 'quiz', 'Quiz', 'published', '{}', '2026-01-02', '2026-01-02');
    INSERT INTO lesson_game_revisions (data_id, assignment_id, body, published_at) VALUES ('noga-quiz', 'a1', '{}', '2026-01-02');
    INSERT INTO homework (id, student_id, task, template, data_id, assigned_at, answer)
      VALUES (1, 1, 'play the quiz', 'quiz', 'noga-quiz', '2026-01-02', 'key');
  `);
  db.exec('PRAGMA foreign_keys = ON');

  migrate(db, MIGRATIONS.filter(m => m.version <= 49));
  assert.equal(versions(db).at(-1), 49);
  assert.ok(hasColumn(db, 'native_results', 'hints') && hasColumn(db, 'native_results', 'revealed'), '049 persists help used on a native round');

  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(r => r.name);
  for (const gone of ['results', 'results_v2', 'game_skills', 'game_filler', 'lesson_game_assignments', 'lesson_game_revisions']) {
    assert.ok(!tables.includes(gone), `${gone} should be dropped`);
  }
  assert.equal(hasColumn(db, 'homework', 'template'), false);
  assert.equal(hasColumn(db, 'homework', 'data_id'), false);
  assert.deepEqual(
    { ...db.prepare(`SELECT id, student_id, task, answer FROM homework`).get() },
    { id: 1, student_id: 1, task: 'play the quiz', answer: 'key' },
    'the homework task itself survives',
  );
  assert.equal(db.prepare(`SELECT COUNT(*) AS c FROM students_v2`).get().c, 1);
  for (const kept of ['native_results', 'native_games']) assert.ok(tables.includes(kept), `${kept} stays`);
});

const LEGACY_GENERATOR_TABLES = ['library_items', 'library_uses', 'lesson_engines', 'drive_items', 'learning_retired_lessons'];
const KEPT_HISTORY_TABLES = ['lessons_v2', 'lesson_materials', 'learning_assignments', 'learning_archive', 'engine_status', 'lesson_requests', 'native_lesson_jobs'];

test('050 on a fresh database leaves no legacy generator state and keeps the history the native pipeline reads', async () => {
  const db = await freshDb();
  migrate(db);
  assert.ok(versions(db).includes(50));
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(r => r.name);
  for (const gone of LEGACY_GENERATOR_TABLES) assert.ok(!tables.includes(gone), `${gone} should not exist`);
  for (const kept of KEPT_HISTORY_TABLES) assert.ok(tables.includes(kept), `${kept} stays`);
  assert.equal(hasColumn(db, 'lesson_report_notes', 'teaching_coverage'), true, 'recorded coverage stays readable');
  assert.equal(hasColumn(db, 'homework', 'held_until'), true);
});

test('050 on a populated database drops only the generator state and keeps every kept row', async () => {
  const db = await freshDb();
  migrate(db, MIGRATIONS.filter(m => m.version <= 49));
  assert.equal(versions(db).includes(50), false);
  // The legacy `lessons` table is created by db.ts, not a migration; rows may point at it.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
    INSERT INTO accounts (id, name, credential, created_at) VALUES (1, 'family', 'x', '2026-01-01');
    INSERT INTO students_v2 (id, code, name, account_id, credential, created_at) VALUES (1, 'noga', 'Noga', 1, 'x', '2026-01-01');
    INSERT INTO lesson_materials (lesson_slug, kind, version, content, origin, published_at, created_at)
      VALUES ('old-lesson', 'plan', 1, '{"title":"Old"}', 'generated', '2026-01-02', '2026-01-02');
    INSERT INTO learning_assignments (lesson_slug, student_id) VALUES ('old-lesson', 1);
    INSERT INTO learning_archive (id, archive_id, fingerprint, slugs, receipt) VALUES (1, 'a1', '${'a'.repeat(64)}', '["old-lesson"]', '{"version":1}');
    INSERT INTO learning_retired_lessons (slug, archive_id) VALUES ('old-lesson', 'a1');
    INSERT INTO library_items (template_id, skill_key, slug, status, updated_at) VALUES ('math-8', 'skill', 'old-lesson', 'ready', '2026-01-02');
    INSERT INTO library_uses (lesson_slug, master_slug, template_id, skill_key, at) VALUES ('copy', 'old-lesson', 'math-8', 'skill', '2026-01-02');
    INSERT INTO lesson_engines (lesson_slug, engine, at) VALUES ('old-lesson', 'claude', '2026-01-02');
    INSERT INTO engine_status (engine, kind, until, at) VALUES ('codex', 'engine-quota', NULL, '2026-01-02');
  `);
  const inserted = db.prepare(`PRAGMA table_info(drive_items)`).all().length > 0;
  assert.ok(inserted, 'the table exists before 050');
  db.exec(`INSERT INTO drive_items (key, file_id, kind, updated_at) VALUES ('k', 'f1', 'lesson', '2026-01-02')`);
  db.exec('PRAGMA foreign_keys = ON');

  migrate(db);
  assert.ok(versions(db).includes(50));
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(r => r.name);
  for (const gone of LEGACY_GENERATOR_TABLES) assert.ok(!tables.includes(gone), `${gone} should be dropped`);
  const count = (t) => db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
  for (const kept of ['lesson_materials', 'learning_assignments', 'learning_archive', 'engine_status', 'students_v2']) {
    assert.equal(count(kept), 1, `${kept} keeps its row`);
  }
  assert.equal(db.prepare(`SELECT slugs FROM learning_archive`).get().slugs, '["old-lesson"]', 'the receipt still names the archived lessons');
});

test('050 is safe to apply twice and out of order', async () => {
  const db = await freshDb();
  migrate(db);
  db.exec('DELETE FROM schema_version WHERE version = 50');
  migrate(db);
  assert.ok(versions(db).includes(50));
});

test('051 adds claim columns on fresh and populated databases and keeps the unique reference index', async () => {
  const fresh = await freshDb();
  migrate(fresh);
  for (const c of ['claimed_at', 'claim_note', 'paid_source', 'paid_reference']) assert.equal(hasColumn(fresh, 'payments', c), true, c);
  const populated = await freshDb();
  migrateUpTo(populated, 50);
  populated.exec(`
    INSERT INTO accounts (name, phone, credential, is_self, created_at) VALUES ('מ', NULL, 'x', 0, '2026-09-01T00:00:00Z');
    INSERT INTO students_v2 (code, name, emoji, account_id, progress, progress_note, credential, created_at) VALUES ('k', 'ק', '🎓', 1, 0, NULL, 'x', '2026-09-01T00:00:00Z');
    INSERT INTO payments (account_id, student_id, date, kind, amount_agorot, status) VALUES (1, 1, '2026-08-12', 'single', 100, 'paid');
  `);
  migrate(populated);
  const row = populated.prepare(`SELECT * FROM payments`).get();
  assert.equal(row.status, 'paid'); assert.equal(row.claimed_at, null);
  populated.exec(`UPDATE payments SET paid_reference = 'r' WHERE id = 1`);
  assert.throws(() => populated.exec(`INSERT INTO payments (account_id, student_id, date, kind, amount_agorot, status, paid_reference) VALUES (1, 1, '2026-08-13', 'single', 100, 'paid', 'r')`), /UNIQUE/);
});

async function ledgerBefore054() {
  const db = await freshDb();
  migrateUpTo(db, 53);
  db.exec(`
    INSERT INTO accounts (id, name, credential, created_at) VALUES (1, 'family', 'x', '2026-09-01');
    INSERT INTO students_v2 (id, code, name, account_id, credential, created_at) VALUES (1, 'kid', 'student', 1, 'x', '2026-09-01');
    INSERT INTO bookings_v2 (id, student_id, start, end, at) VALUES (1, 1, '2026-09-02T10:00', '2026-09-02T10:45', '2026-09-01');
  `);
  const insert = db.prepare(`
    INSERT INTO payments (account_id, student_id, booking_id, date, kind, amount_agorot, status)
    VALUES (1, 1, ?, '2026-09-02', 'single', 12000, ?)
  `);
  return { db, insert };
}

test('054 allows only one live charge per booking and preserves void and unlinked charges', async () => {
  const { db, insert } = await ledgerBefore054();
  insert.run(1, 'paid');
  insert.run(1, 'void');
  migrate(db);

  assert.equal(db.prepare(`SELECT paid_at FROM payments WHERE id = 1`).get().paid_at, null);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM payment_events`).get().n, 0);
  assert.throws(() => insert.run(1, 'owed'), /UNIQUE constraint failed: payments.booking_id/);
  assert.throws(() => db.exec(`UPDATE payments SET status = 'owed' WHERE id = 2`), /UNIQUE/);
  insert.run(1, 'void');
  insert.run(null, 'owed');
  insert.run(null, 'owed');
});

test('054 rolls back on duplicate live charges without rewriting the ledger', async () => {
  const { db, insert } = await ledgerBefore054();
  insert.run(1, 'paid');
  insert.run(1, 'owed');
  const before = db.prepare(`SELECT * FROM payments ORDER BY id`).all();

  assert.throws(() => migrate(db), /migration 054_payment_ledger failed: UNIQUE constraint failed: payments.booking_id/);
  assert.equal(versions(db).includes(54), false);
  assert.deepEqual(db.prepare(`SELECT * FROM payments ORDER BY id`).all(), before);
});

test('059 assigns ownership to the lowest active teacher', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version < 59));
    db.exec('UPDATE teachers SET active = 0 WHERE id = 1');
    migrate(db);
    assert.deepEqual(db.prepare("SELECT id FROM teachers WHERE role = 'owner'").all().map(row => row.id), [2]);
  } finally { db.close(); }
});

test('059 bootstraps a password-only owner when every teacher is inactive', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version < 59));
    db.exec('UPDATE teachers SET active=0');
    const inactive = db.prepare('SELECT id FROM teachers ORDER BY id').all();
    migrate(db);
    migrate(db);
    assert.deepEqual(db.prepare('SELECT id FROM teachers WHERE active=0 ORDER BY id').all(), inactive);
    assert.deepEqual(db.prepare('SELECT role, email FROM teachers WHERE active=1').all().map(r => ({ ...r })),
      [{ role: 'owner', email: null }]);
  } finally { db.close(); }
});

test('boot installs weekly holds when 062 is recorded and 061 is missing', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version <= 62 && m.version !== 61));
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v, 62);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='booking_hold_slots'").get(), undefined);
    const account = db.prepare("INSERT INTO accounts (name, credential, is_self, created_at) VALUES ('Family','x',0,'2026-11-01')").run();
    const start = '2026-12-07T09:00:00Z', end = '2026-12-07T10:30:00Z';
    const hold = db.prepare(`INSERT INTO pending_bookings (account_id, body, start, "end", at, expires_at)
      VALUES (?, '{}', ?, ?, '2026-11-30', '2026-12-01')`).run(account.lastInsertRowid, start, end);
    migrate(db);
    assert.equal(db.prepare('SELECT validated_intake FROM pending_bookings WHERE id=?').get(hold.lastInsertRowid).validated_intake, null);
    const slot = db.prepare('SELECT start, "end" FROM booking_hold_slots WHERE hold_id=?').get(hold.lastInsertRowid);
    assert.deepEqual({ ...slot }, { start, end });
    assert.equal(db.prepare('SELECT count(*) AS n FROM schema_version WHERE version=61').get().n, 1);
    migrate(db);
  } finally {
    db.close();
  }
});

test('069 keeps the linked event calendar when the assigned tutor changes', async () => {
  const { db } = await ledgerBefore054();
  try {
    migrate(db, CANDIDATE_MIGRATIONS);
    db.exec(`UPDATE teachers SET calendar_id='old@example.test' WHERE id=1;
      UPDATE bookings_v2 SET teacher_id=1, calendar_event_id='original-event' WHERE id=1`);
    migrate(db);
    db.exec("UPDATE teachers SET calendar_id='changed@example.test' WHERE id=1; UPDATE bookings_v2 SET teacher_id=2");
    const link = db.prepare('SELECT calendar_event_id, event_calendar_id, event_create_pending FROM bookings_v2 WHERE id=1').get();
    assert.deepEqual({ ...link }, { calendar_event_id: 'original-event', event_calendar_id: 'old@example.test', event_create_pending: 0 });
  } finally { db.close(); }
});


for (const homeworkAssigner of [false, true]) test(`released main Calendar066/history067/homework068=${homeworkAssigner} upgrades without losing candidate migration identities or data`,async()=>{
 const {db}=await ledgerBefore054();
 try{
  migrate(db,MIGRATIONS.filter(m=>m.version<=65));
  db.exec("UPDATE bookings_v2 SET calendar_event_id='retained-event' WHERE id=1");
  const main066="\nALTER TABLE bookings_v2 ADD COLUMN event_calendar_id TEXT;\nALTER TABLE bookings_v2 ADD COLUMN event_create_pending INTEGER NOT NULL DEFAULT 0;\n\n-- Earlier releases stored only the event id. Capture the best available\n-- calendar before an assignment or tutor setting can change.\nUPDATE bookings_v2 SET event_calendar_id = (\n  SELECT calendar_id FROM teachers WHERE id = COALESCE(bookings_v2.teacher_id,\n    (SELECT MIN(id) FROM teachers WHERE active = 1))\n) WHERE calendar_event_id IS NOT NULL;\n";
  const main067="\nALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';\nALTER TABLE learning_feedback_runs ADD COLUMN homework_edit_pending INTEGER NOT NULL DEFAULT 0;\nUPDATE learning_feedback_runs AS r SET homework_edit_pending=1\n WHERE accepted_at IS NOT NULL AND state NOT IN ('accepted','cancelled')\n AND json_array_length(proposal,'$.patches')>0\n AND EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=r.file_id AND a.kind='homework')\n AND NOT EXISTS(SELECT 1 FROM native_homework_delivery d WHERE d.doc_id=r.file_id)\n AND NOT EXISTS(SELECT 1 FROM learning_feedback_runs n WHERE n.file_id=r.file_id AND n.id>r.id\n   AND n.state='accepted' AND json_array_length(n.proposal,'$.patches')>0);\n";
  migrate(db,[{version:66,name:'released-main-calendar',sql:main066},{version:67,name:'released-main-feedback',sql:main067}]);
  if (homeworkAssigner) migrate(db,[{version:68,name:'released-main-homework',sql:'ALTER TABLE homework ADD COLUMN assigned_by_teacher_id INTEGER REFERENCES teachers(id);'}]);
  const stamps = db.prepare('SELECT * FROM schema_version ORDER BY version').all();
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='booking_questionnaires'").get(),undefined);
  migrate(db);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='booking_questionnaires'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='learning_feedback_homework_hold'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='native_practice_candidates'").get());
  assert.equal(db.prepare('SELECT calendar_event_id FROM bookings_v2 WHERE id=1').get().calendar_event_id,'retained-event');
  assert.deepEqual(MIGRATIONS.filter(m=>m.version>=65&&m.version<=68).map(m=>m.name),['065_report_material_authorizations','066_booking_event_calendar','067_feedback_review_history','068_homework_assigner']);
  migrate(db);
  assert.equal(db.prepare('SELECT count(*) AS n FROM schema_version WHERE version>=65').get().n,MIGRATIONS.filter(m=>m.version>=65).length);
  for (const stamp of stamps) assert.deepEqual(db.prepare('SELECT * FROM schema_version WHERE version=?').get(stamp.version), stamp);
  assert.equal(db.prepare('PRAGMA table_info(homework)').all().filter(row=>row.name==='assigned_by_teacher_id').length,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
});
