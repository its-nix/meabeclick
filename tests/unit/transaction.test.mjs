import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'txn-')), 'results.db');
const { inTransaction, handle } = await import('../../src/lib/server/db.ts');

// A throwaway table, private to this test file, so these tests exercise
// real BEGIN/COMMIT/ROLLBACK against node:sqlite rather than mocking it —
// and never touch the tables the app's own code owns.
handle().exec(`CREATE TABLE IF NOT EXISTS txn_probe (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`);

const insert = (label) => handle().prepare(`INSERT INTO txn_probe (label) VALUES (?)`).run(label);
const labels = () => handle().prepare(`SELECT label FROM txn_probe ORDER BY id`).all().map(r => r.label);

test('inTransaction commits every write on success', () => {
  const before = labels().length;
  inTransaction(() => {
    insert('a');
    insert('b');
  });
  const after = labels();
  assert.equal(after.length, before + 2);
  assert.deepEqual(after.slice(-2), ['a', 'b']);
});

test('inTransaction rolls back every write on a throw', () => {
  const before = labels();
  assert.throws(() => {
    inTransaction(() => {
      insert('doomed-1');
      insert('doomed-2');
      throw new Error('boom');
    });
  }, /boom/);
  assert.deepEqual(labels(), before, 'writes made before the throw must not persist');
});

test('inTransaction rethrows the original error object, not a wrapper', () => {
  const original = new Error('the exact instance');
  original.code = 'MARKER';
  let caught;
  try {
    inTransaction(() => { throw original; });
  } catch (err) {
    caught = err;
  }
  assert.equal(caught, original, 'the rethrown error must be === the original');
  assert.equal(caught.code, 'MARKER');
});

test('a nested inTransaction call does not throw, and the outer commit persists it', () => {
  const before = labels().length;
  inTransaction(() => {
    insert('outer');
    inTransaction(() => {
      insert('inner');
    });
  });
  const after = labels();
  assert.equal(after.length, before + 2);
  assert.deepEqual(after.slice(-2), ['outer', 'inner']);
});

test('a throw inside a nested call rolls back the whole outer transaction', () => {
  const before = labels();
  assert.throws(() => {
    inTransaction(() => {
      insert('outer-doomed');
      inTransaction(() => {
        insert('inner-doomed');
        throw new Error('nested boom');
      });
    });
  }, /nested boom/);
  assert.deepEqual(labels(), before, 'neither the outer nor the inner write may persist');
});

test('automatic SQLite rollback and a broken rollback logger preserve the primary error', () => {
  const db = handle(), before = labels(), originalLogger = console.error;
  db.exec("CREATE TEMP TRIGGER txn_force_rollback BEFORE INSERT ON txn_probe WHEN NEW.label='force-rollback' BEGIN SELECT RAISE(ROLLBACK,'primary-rollback'); END");
  const rollbackLogs = [];
  console.error = (...args) => { rollbackLogs.push(args); throw Error('logger-error'); };
  let failure;
  try {
    try { inTransaction(() => insert('force-rollback')); } catch (error) { failure = error; }
  } finally {
    console.error = originalLogger;
    db.exec('DROP TRIGGER txn_force_rollback');
  }
  assert.equal(rollbackLogs.length, 1, 'the explicit rollback failure must reach the throwing logger');
  assert.equal(rollbackLogs[0][0], '[db] ROLLBACK failed:');
  assert.equal(rollbackLogs[0][1].code, 'ERR_SQLITE_ERROR');
  assert.equal(failure?.errcode, 1811);
  assert.equal(failure?.message, 'primary-rollback');
  assert.equal(db.isTransaction, false);
  assert.deepEqual(labels(), before);
  assert.equal(inTransaction(() => 17), 17);
});

test('a failing explicit rollback while the transaction is active cannot mask the primary error', () => {
  const db = handle(), originalExec = db.exec, originalLogger = console.error;
  const primary = Error('primary-body'), rollback = Error('rollback-failed');
  let failure, rollbackAttempts = 0, rollbackLogs = 0, activeAtRollback = false;
  db.exec = function (sql) {
    if (sql === 'ROLLBACK') {
      rollbackAttempts++;
      activeAtRollback = this.isTransaction;
      throw rollback;
    }
    return originalExec.call(this, sql);
  };
  console.error = () => { rollbackLogs++; throw Error('logger-error'); };
  try {
    try { inTransaction(() => { throw primary; }); } catch (error) { failure = error; }
  } finally {
    db.exec = originalExec;
    console.error = originalLogger;
    if (db.isTransaction) db.exec('ROLLBACK');
  }
  assert.equal(activeAtRollback, true);
  assert.equal(rollbackAttempts, 1);
  assert.equal(rollbackLogs, 1);
  assert.equal(failure, primary);
  assert.equal(db.isTransaction, false);
  assert.equal(inTransaction(() => 19), 19);
});
