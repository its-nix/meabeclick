import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const directory = await mkdtemp(join(tmpdir(), 'db-lock-wait-'));
const path = join(directory, 'results.db');
process.env.DATA_DIR = directory;
process.env.DB_PATH = path;
const { handle, inTransaction } = await import('../../src/lib/server/db.ts');
after(async () => {
  handle().close();
  await rm(directory, { recursive: true, force: true });
});

test('a write waits for another process that is reading the database', { timeout: 10_000 }, async (t) => {
  handle().exec('CREATE TABLE lock_probe (value TEXT)');
  // Holds a read lock, as a backup or a metrics script does, then lets go.
  const reader = spawn(process.execPath, ['--no-warnings', '-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    db.exec('BEGIN');
    db.prepare('SELECT COUNT(*) FROM lock_probe').get();
    process.stdout.write('reading');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 400);
  `, path], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { reader.kill(); });
  const closed = once(reader, 'close');
  const first = await Promise.race([once(reader.stdout, 'data').then(([chunk]) => String(chunk)), closed]);
  assert.equal(first, 'reading');

  inTransaction(() => handle().prepare('INSERT INTO lock_probe VALUES (?)').run('saved'));

  assert.equal(handle().prepare('SELECT COUNT(*) AS n FROM lock_probe').get().n, 1);
  assert.equal((await closed)[0], 0);
});
