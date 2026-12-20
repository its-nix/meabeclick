import type { DatabaseSync } from 'node:sqlite';
import type { DriveApi } from './api.ts';
import { FIXED_FOLDERS, type FolderSpec } from './layout.ts';

export function folderId(db: DatabaseSync, key: string): string | null {
  const r = db.prepare('SELECT drive_id FROM drive_folders WHERE key = ?').get(key) as { drive_id: string } | undefined;
  return r?.drive_id ?? null;
}

/**
 * Creations in flight, per database and key. Drive's search lags behind its creates, so the registry is the only
 * truth, and two callers wanting one new folder must share one creation instead of making twins.
 */
const inFlight = new WeakMap<DatabaseSync, Map<string, Promise<string>>>();

function ensureOne(db: DatabaseSync, api: DriveApi, spec: FolderSpec, now: Date): Promise<string> {
  const known = folderId(db, spec.key);
  if (known) return Promise.resolve(known);
  let map = inFlight.get(db);
  if (!map) inFlight.set(db, (map = new Map()));
  const running = map.get(spec.key);
  if (running) return running;
  const job = (async () => {
    const parentId = spec.parent === null ? null : folderId(db, spec.parent);
    if (spec.parent !== null && !parentId) throw new Error(`no parent folder ${spec.parent}`);
    const { id } = await api.createFolder(spec.name, parentId, { meabeclick: 'v1', meabeclickKey: spec.key });
    db.prepare('INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES (?, ?, ?, ?)').run(spec.key, id, spec.name, now.toISOString());
    return id;
  })().finally(() => map.delete(spec.key));
  map.set(spec.key, job);
  return job;
}

/** Creates the specs that are missing, parents first. Returns the last spec's Drive id. */
export async function ensureFolders(db: DatabaseSync, api: DriveApi, specs: readonly FolderSpec[], now: Date): Promise<string> {
  if (specs.length === 0) throw new Error('no folders asked for');
  let last = '';
  for (const spec of specs) last = await ensureOne(db, api, spec, now);
  return last;
}

/** The fixed layout, then the root shared with every tutor. */
export async function setUpRoot(db: DatabaseSync, api: DriveApi, now: Date): Promise<void> {
  await ensureFolders(db, api, FIXED_FOLDERS, now);
  const conn = db.prepare('SELECT google_email FROM drive_connection WHERE id = 1').get() as { google_email: string } | undefined;
  await shareWithTutors(db, api, conn?.google_email ?? '', now);
}

/**
 * Shares the root, as viewer, with each active tutor not yet shared, owners included: only the Drive account itself
 * already has it. (A second owner is not the Drive account and could not see the folder otherwise.)
 * A failure for one tutor is left out of the result and retried on the next run.
 */
export async function shareWithTutors(db: DatabaseSync, api: DriveApi, ownerEmail: string, now: Date): Promise<string[]> {
  const root = folderId(db, 'root');
  if (!root) throw new Error('no parent folder root');
  const tutors = db.prepare(
    "SELECT email FROM tutors WHERE active = 1 AND email <> ? AND email NOT IN (SELECT email FROM drive_shares) ORDER BY id",
  ).all(ownerEmail.toLowerCase()) as { email: string }[];
  const shared: string[] = [];
  for (const { email } of tutors) {
    try {
      const { permissionId } = await api.shareAsViewer(root, email);
      db.prepare('INSERT OR IGNORE INTO drive_shares (email, permission_id, shared_at) VALUES (?, ?, ?)').run(email, permissionId, now.toISOString());
      shared.push(email);
    } catch (e) {
      console.error(`drive: sharing the root with a tutor failed: ${(e as { code?: string }).code ?? 'error'}`);
    }
  }
  return shared;
}
