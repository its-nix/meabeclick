// Backs up the new backend's database: a local copy, then the owner's Drive (MeaBeclick/backups), 14 days each.
// Usage: node scripts/backend/backup-db.mjs
// The directory is BACKUP_DIR, else <DATA_DIR or ./data>/backups. Exits 1 only if the local copy fails.
// The nightly timer runs it inside the app container: server/backup-db.sh (meabeclick-backup.service).
import { chmodSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { database } from '../../frontend/lib/server/db.ts';
import { driveConfig } from '../../frontend/lib/server/drive/connection.ts';
import { connectedDriveApi } from '../../frontend/lib/server/drive/api.ts';
import { runBackup } from '../../frontend/lib/server/backup.ts';

const dir = process.env.BACKUP_DIR || resolve(process.env.DATA_DIR || './data', 'backups');
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const db = database();
  const api = connectedDriveApi({ db, config: driveConfig(), now: () => new Date() });
  const { path, uploaded } = await runBackup({ db, dir, api, now: new Date(), log: line => console.error(line) });
  console.log(path);
  console.log(uploaded ? 'uploaded' : 'local only');
} catch (err) {
  console.error(`backup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
