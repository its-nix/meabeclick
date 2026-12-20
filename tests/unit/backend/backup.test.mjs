import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { DriveError } from '../../../frontend/lib/server/drive/api.ts';
import { setUpRoot } from '../../../frontend/lib/server/drive/folders.ts';
import { backupName, pruneDriveBackups, pruneLocalBackups, runBackup, snapshotDatabase } from '../../../frontend/lib/server/backup.ts';
import { fakeDrive } from './drive-fake.mjs';
import { NOW } from './helpers.mjs';

const now = new Date(NOW); // 2026-12-19 12:00 in Israel
const tmp = () => mkdtempSync(join(tmpdir(), 'mb-backup-'));

function live() {
  const dir = tmp();
  const db = openDatabase(join(dir, 'live.db'));
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('owner@example.com', 'Owner', 'owner', ?)").run(NOW);
  return { db, dir };
}

test('a snapshot is a full, private copy', () => {
  const { db, dir } = live();
  const out = join(dir, 'backups');
  const path = snapshotDatabase(db, out, now);
  assert.equal(backupName(now), 'meabeclick-2026-12-19-1200.db');
  assert.equal(path, join(out, 'meabeclick-2026-12-19-1200.db'));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const copy = openDatabase(path);
  assert.equal(copy.prepare('SELECT email FROM tutors').get().email, 'owner@example.com');
});

test('local retention keeps 14 days and only backup files', () => {
  const dir = tmp();
  for (const n of ['meabeclick-2026-12-05-0300.db', 'meabeclick-2026-12-06-0300.db', 'meabeclick-2026-12-19-0300.db', 'notes.txt', 'meabeclick-2026-01-01-0300.db.part']) {
    writeFileSync(join(dir, n), 'x');
  }
  assert.deepEqual(pruneLocalBackups(dir, 14, now), ['meabeclick-2026-12-05-0300.db']);
  assert.deepEqual(readdirSync(dir).sort(), ['meabeclick-2026-01-01-0300.db.part', 'meabeclick-2026-12-06-0300.db', 'meabeclick-2026-12-19-0300.db', 'notes.txt']);
});

test('a failed upload keeps the local backup and reports it', async () => {
  const { db, dir } = live();
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  d.fail.upload = 'quota';
  const lines = [];
  const r = await runBackup({ db, dir: join(dir, 'b'), api: d.api, now, log: l => lines.push(l) });
  assert.equal(r.uploaded, false);
  assert.ok(existsSync(r.path));
  assert.ok(lines.includes('drive upload failed: quota'), lines.join('\n'));
  assert.equal(d.calls.filter(c => c.op === 'trash').length, 0);
});

test('a good run uploads the copy as a backup row', async () => {
  const { db, dir } = live();
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const r = await runBackup({ db, dir: join(dir, 'b'), api: d.api, now, log: () => {} });
  assert.equal(r.uploaded, true);
  const row = db.prepare("SELECT folder_key, kind, mime_type, name FROM drive_files").get();
  assert.deepEqual({ ...row }, { folder_key: 'backups', kind: 'backup', mime_type: 'application/x-sqlite3', name: 'meabeclick-2026-12-19-1200.db' });
});

test('without Drive the run says it is local only', async () => {
  const { db, dir } = live();
  const lines = [];
  const r = await runBackup({ db, dir: join(dir, 'b'), api: null, now, log: l => lines.push(l) });
  assert.equal(r.uploaded, false);
  assert.deepEqual(lines, ['drive not connected; local backup only']);
});

test('Drive retention keeps the newest backup and touches only backup rows', async () => {
  const db = openDatabase(':memory:');
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const add = (driveId, name, kind, folder) =>
    db.prepare("INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, created_at) VALUES (?, ?, ?, ?, 'x', 1, 'h', ?)").run(driveId, folder, name, kind, NOW);
  add('old', 'meabeclick-2026-12-01-0300.db', 'backup', 'backups');
  add('new', 'meabeclick-2026-12-19-0300.db', 'backup', 'backups');
  add('fam', 'meabeclick-2026-11-01-0300.db', 'family-file', 'inbox/booking-files');
  assert.equal(await pruneDriveBackups(db, d.api, 14, now), 1);
  assert.deepEqual(d.calls.filter(c => c.op === 'trash').map(c => c.id), ['old']);

  // Even when every backup is old, the newest one stays.
  const later = new Date('2027-02-01T10:00:00.000Z');
  assert.equal(await pruneDriveBackups(db, d.api, 14, later), 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM drive_files WHERE kind = 'backup' AND trashed_at IS NULL").get().n, 1);
});

test('the script backs up without Drive', () => {
  const dir = tmp();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, MEABECLICK_DB_PATH: join(dir, 'live.db'), BACKUP_DIR: join(dir, 'backups') };
  const r = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/backup-db.mjs'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /local only$/);
  assert.equal(readdirSync(join(dir, 'backups')).filter(n => /^meabeclick-.*\.db$/.test(n)).length, 1);
  assert.equal(statSync(join(dir, 'backups')).mode & 0o777, 0o700);
});
