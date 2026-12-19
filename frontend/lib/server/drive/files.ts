import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { DriveError, type DriveApi } from './api.ts';
import { folderId } from './folders.ts';

export type DriveFileKind = 'lesson-notes' | 'family-file' | 'answer-file' | 'homework-version' | 'solutions-version' | 'game-version' | 'figure' | 'backup';

export interface StoredFile {
  id: number; driveId: string; folderKey: string; name: string; kind: DriveFileKind; mimeType: string; size: number;
  sha256: string; studentId: number | null; createdAt: string; trashedAt: string | null;
}

/** A stored file that is gone from Drive or no longer matches its fingerprint. */
export class IntegrityError extends Error {
  fileId: number;
  problem: 'missing' | 'changed';
  constructor(fileId: number, problem: 'missing' | 'changed') {
    super(`drive file ${fileId} is ${problem}`);
    this.fileId = fileId;
    this.problem = problem;
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Row = {
  id: number; drive_id: string; folder_key: string; name: string; kind: DriveFileKind; mime_type: string; size: number;
  sha256: string; student_id: number | null; created_at: string; trashed_at: string | null;
};
const fromRow = (r: Row): StoredFile => ({
  id: Number(r.id), driveId: r.drive_id, folderKey: r.folder_key, name: r.name, kind: r.kind, mimeType: r.mime_type,
  size: Number(r.size), sha256: r.sha256, studentId: r.student_id === null ? null : Number(r.student_id), createdAt: r.created_at, trashedAt: r.trashed_at,
});

export function getStoredFile(db: DatabaseSync, id: number): StoredFile | null {
  const r = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id) as Row | undefined;
  return r ? fromRow(r) : null;
}

/** Uploads into a registered folder and records the row. Drive never keeps a file the database does not know. */
export async function storeFile(
  db: DatabaseSync, api: DriveApi,
  f: { folderKey: string; name: string; kind: DriveFileKind; mimeType: string; bytes: Uint8Array; studentId?: number | null },
  now: Date,
): Promise<StoredFile> {
  const parentId = folderId(db, f.folderKey);
  if (!parentId) throw new Error(`no folder ${f.folderKey}`);
  const sha256 = sha256Hex(f.bytes);
  const up = await api.upload({ name: f.name, parentId, mimeType: f.mimeType, bytes: f.bytes, appProperties: { meabeclick: 'v1', meabeclickKind: f.kind } });
  let id: number;
  try {
    const r = db.prepare(
      'INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, student_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(up.id, f.folderKey, f.name, f.kind, f.mimeType, f.bytes.byteLength, sha256, f.studentId ?? null, now.toISOString());
    id = Number(r.lastInsertRowid);
  } catch (e) {
    await api.trash(up.id).catch(() => console.error('drive: could not trash an upload the database refused'));
    throw e;
  }
  return getStoredFile(db, id)!;
}

function recordIssue(db: DatabaseSync, fileId: number, problem: 'missing' | 'changed', now: Date): never {
  db.prepare('INSERT OR IGNORE INTO drive_issues (file_id, problem, found_at) VALUES (?, ?, ?)').run(fileId, problem, now.toISOString());
  throw new IntegrityError(fileId, problem);
}

/** The file's bytes, only if they still match the row. A mismatch is recorded once and refused. */
export async function readStoredFile(db: DatabaseSync, api: DriveApi, id: number, now: Date): Promise<{ file: StoredFile; bytes: Uint8Array }> {
  const file = getStoredFile(db, id);
  if (!file) throw new Error(`no file ${id}`);
  if (file.trashedAt) throw new Error(`trashed file ${id}`);
  let bytes: Uint8Array;
  try {
    bytes = await api.download(file.driveId);
  } catch (e) {
    if (e instanceof DriveError && e.code === 'not-found') recordIssue(db, id, 'missing', now);
    throw e;
  }
  if (bytes.byteLength !== file.size || sha256Hex(bytes) !== file.sha256) recordIssue(db, id, 'changed', now);
  db.prepare('UPDATE drive_issues SET resolved_at = ? WHERE file_id = ? AND resolved_at IS NULL').run(now.toISOString(), id);
  return { file, bytes };
}

export async function moveStoredFile(db: DatabaseSync, api: DriveApi, id: number, toFolderKey: string, studentId: number | null): Promise<void> {
  const file = getStoredFile(db, id);
  if (!file) throw new Error(`no file ${id}`);
  const from = folderId(db, file.folderKey), to = folderId(db, toFolderKey);
  if (!to) throw new Error(`no folder ${toFolderKey}`);
  if (!from) throw new Error(`no folder ${file.folderKey}`);
  await api.move(file.driveId, from, to);
  db.prepare('UPDATE drive_files SET folder_key = ?, student_id = ? WHERE id = ?').run(toFolderKey, studentId, id);
}

/** Moves the file to the owner's Drive trash (recoverable for 30 days), then marks the row. */
export async function trashStoredFile(db: DatabaseSync, api: DriveApi, id: number, now: Date): Promise<void> {
  const file = getStoredFile(db, id);
  if (!file) throw new Error(`no file ${id}`);
  if (file.trashedAt) return;
  await api.trash(file.driveId);
  db.prepare('UPDATE drive_files SET trashed_at = ? WHERE id = ?').run(now.toISOString(), id);
}

export function openIssues(db: DatabaseSync): { fileId: number; problem: 'missing' | 'changed'; foundAt: string }[] {
  return (db.prepare('SELECT file_id, problem, found_at FROM drive_issues WHERE resolved_at IS NULL ORDER BY id').all() as
    { file_id: number; problem: 'missing' | 'changed'; found_at: string }[]).map(r => ({ fileId: Number(r.file_id), problem: r.problem, foundAt: r.found_at }));
}
