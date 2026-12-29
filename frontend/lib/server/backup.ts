import type { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DriveApi } from './drive/api.ts';
import { storeFile, trashStoredFile } from './drive/files.ts';

export const BACKUP_KEEP_DAYS = 14;
const NAME = /^meabeclick-(\d{4}-\d\d-\d\d)-\d{4}\.db$/;
const LESSONS_NAME = /^lessons-(\d{4}-\d\d-\d\d)-\d{4}\.tar$/;

function israelParts(now: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}

const israelDate = (now: Date) => {
  const p = israelParts(now);
  return `${p.year}-${p.month}-${p.day}`;
};

const stamp = (now: Date) => {
  const p = israelParts(now);
  return `${p.year}-${p.month}-${p.day}-${p.hour}${p.minute}`;
};

/** meabeclick-YYYY-MM-DD-HHmm.db, in Israel time. */
export const backupName = (now: Date): string => `meabeclick-${stamp(now)}.db`;
/** lessons-YYYY-MM-DD-HHmm.tar: the lesson agent's student folders, one Git bundle each. */
export const lessonsBackupName = (now: Date): string => `lessons-${stamp(now)}.tar`;

/** The oldest date still kept: today (Israel) minus keepDays − 1. */
function cutoff(keepDays: number, now: Date): string {
  const today = new Date(`${israelDate(now)}T00:00:00.000Z`);
  return new Date(today.getTime() - (keepDays - 1) * 86_400_000).toISOString().slice(0, 10);
}

/** A consistent copy through VACUUM INTO, readable only by its owner. Returns the path. */
export function snapshotDatabase(db: DatabaseSync, dir: string, now: Date): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, backupName(now));
  rmSync(path, { force: true }); // VACUUM INTO refuses an existing file; a second run in one minute replaces it
  db.prepare('VACUUM INTO ?').run(path);
  chmodSync(path, 0o600);
  return path;
}

/** Removes local backups older than the window. Touches only files named like a backup. Returns the names removed. */
export function pruneLocalBackups(dir: string, keepDays: number, now: Date): string[] {
  const keepFrom = cutoff(keepDays, now);
  const removed: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const m = NAME.exec(name);
    if (m && m[1] < keepFrom) {
      rmSync(join(dir, name), { force: true });
      removed.push(name);
    }
  }
  return removed;
}

/** Trashes one kind of Drive backup older than the window: only untrashed backup rows, and never the newest. Returns the count. */
export async function pruneDriveBackups(db: DatabaseSync, api: DriveApi, keepDays: number, now: Date, pattern: RegExp = NAME): Promise<number> {
  const keepFrom = cutoff(keepDays, now);
  const rows = (db.prepare("SELECT id, name FROM drive_files WHERE kind = 'backup' AND trashed_at IS NULL").all() as { id: number; name: string }[])
    .map(r => ({ id: Number(r.id), name: r.name, date: pattern.exec(r.name)?.[1] ?? null }))
    .filter((r): r is { id: number; name: string; date: string } => r.date !== null)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id));
  const newest = rows.at(-1);
  let trashed = 0;
  for (const r of rows) {
    if (r === newest || r.date >= keepFrom) continue;
    await trashStoredFile(db, api, r.id, now);
    trashed++;
  }
  return trashed;
}

/**
 * The nightly backup: a local copy, local retention, then the upload and Drive retention.
 * A Drive failure is logged and never fails the local backup.
 */
export async function runBackup(deps: { db: DatabaseSync; dir: string; api: DriveApi | null; now: Date; log: (line: string) => void }): Promise<{ path: string; uploaded: boolean }> {
  const { db, dir, api, now, log } = deps;
  const path = snapshotDatabase(db, dir, now);
  pruneLocalBackups(dir, BACKUP_KEEP_DAYS, now);
  if (!api) {
    log('drive not connected; local backup only');
    return { path, uploaded: false };
  }
  try {
    await storeFile(db, api, { folderKey: 'backups', name: backupName(now), kind: 'backup', mimeType: 'application/x-sqlite3', bytes: readFileSync(path) }, now);
  } catch (e) {
    log(`drive upload failed: ${(e as { code?: string }).code ?? (e as Error).message}`);
    return { path, uploaded: false };
  }
  try {
    await pruneDriveBackups(db, api, BACKUP_KEEP_DAYS, now);
  } catch (e) {
    log(`drive retention failed: ${(e as { code?: string }).code ?? (e as Error).message}`);
  }
  return { path, uploaded: true };
}

/** Stores the lesson agent's nightly copy of the student folders, and keeps 14 days of them. */
export async function storeLessonsBackup(db: DatabaseSync, api: DriveApi, bytes: Uint8Array, now: Date): Promise<void> {
  await storeFile(db, api, { folderKey: 'backups', name: lessonsBackupName(now), kind: 'backup', mimeType: 'application/x-tar', bytes }, now);
  await pruneDriveBackups(db, api, BACKUP_KEEP_DAYS, now, LESSONS_NAME);
}
