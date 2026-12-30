/**
 * The library (migration 9): one item per hw-/game- id, and one immutable version row per saved Drive file.
 *
 * writeVersion is the only way a version file reaches library/: it validates the file, refuses one that names the
 * student, then uploads. Readers check every file against its fingerprint. Every version is also kept in
 * game_copies (named for its first use), keyed by fingerprint: a game still plays when Drive is slow, and the lesson
 * agent hears what a homework question asked. A copy that no longer matches is never played.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import {
  gameProblems, homeworkProblems, serializeLibraryFile, type CardsFile, type GameFile, type LibraryFile, type LibraryTags,
} from '../../practice/formats.ts';
import { personalNameFound } from '../../practice/personal.ts';
import { inTransaction } from '../db.ts';
import { DriveError, type DriveApi } from '../drive/api.ts';
import { IntegrityError, readStoredFile, sha256Hex, storeFile, trashStoredFile } from '../drive/files.ts';
import { ensureFolders } from '../drive/folders.ts';
import { libraryItemFolder, libraryItemId } from '../drive/layout.ts';

export type LibraryKind = 'homework' | 'game';
export type Approver = { kind: 'tutor'; tutorId: number } | { kind: 'system' };
export interface LibraryItem {
  id: number; code: string; kind: LibraryKind; slot: string; studentId: number | null; bookingId: number | null;
  reportId: number | null; status: 'active' | 'dismissed' | 'dropped'; createdAt: string;
}
export interface LibraryVersion {
  id: number; itemId: number; version: number; fileId: number; sha256: string; title: string; tags: LibraryTags;
  /** Homework questions, or flashcards; null for other games. */
  questionCount: number | null;
  savedByTutorId: number | null; approvedBy: Approver | null; approvedAt: string | null; createdAt: string;
}

export class PersonalDetailsError extends Error {
  code = 'personal' as const;
  constructor() {
    super('the file names the student');
  }
}

export class InvalidLibraryFileError extends Error {
  code = 'invalid' as const;
  problems: string[];
  constructor(problems: string[]) {
    super('invalid library file');
    this.problems = problems;
  }
}

type Deps = { db: DatabaseSync; drive: DriveApi; master: MasterTree; now: Date };

type ItemRow = {
  id: number; kind: LibraryKind; slot: string; made_for_student_id: number | null; made_for_booking_id: number | null;
  made_for_report_id: number | null; status: LibraryItem['status']; created_at: string;
};
const nullableId = (v: number | null) => (v === null ? null : Number(v));
const itemOf = (r: ItemRow): LibraryItem => ({
  id: Number(r.id), code: libraryItemId(r.kind, Number(r.id)), kind: r.kind, slot: r.slot, studentId: nullableId(r.made_for_student_id),
  bookingId: nullableId(r.made_for_booking_id), reportId: nullableId(r.made_for_report_id), status: r.status, createdAt: r.created_at,
});

type VersionRow = {
  id: number; item_id: number; version: number; file_id: number; sha256: string; title: string; tags: string; question_count: number | null;
  saved_by_tutor_id: number | null; approved_by_tutor_id: number | null; approved_by_system: number; approved_at: string | null; created_at: string;
};
const versionOf = (r: VersionRow): LibraryVersion => ({
  id: Number(r.id), itemId: Number(r.item_id), version: Number(r.version), fileId: Number(r.file_id), sha256: r.sha256, title: r.title,
  tags: JSON.parse(r.tags) as LibraryTags, questionCount: nullableId(r.question_count), savedByTutorId: nullableId(r.saved_by_tutor_id),
  approvedBy: r.approved_at === null ? null : Number(r.approved_by_system) === 1 ? { kind: 'system' } : { kind: 'tutor', tutorId: Number(r.approved_by_tutor_id) },
  approvedAt: r.approved_at, createdAt: r.created_at,
});

/** The item for this slot, created on first call. */
export function ensureItem(
  db: DatabaseSync, i: { kind: LibraryKind; slot: string; studentId: number | null; bookingId: number | null; reportId: number | null }, now: Date,
): LibraryItem {
  db.prepare(`INSERT INTO library_items (kind, slot, made_for_student_id, made_for_booking_id, made_for_report_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(slot) DO NOTHING`).run(i.kind, i.slot, i.studentId, i.bookingId, i.reportId, now.toISOString());
  const item = itemOf(db.prepare('SELECT * FROM library_items WHERE slot = ?').get(i.slot) as ItemRow);
  if (item.kind !== i.kind) throw new Error(`slot ${i.slot} holds a ${item.kind}`);
  return item;
}

export function getItem(db: DatabaseSync, id: number): LibraryItem | null {
  const r = db.prepare('SELECT * FROM library_items WHERE id = ?').get(id) as ItemRow | undefined;
  return r ? itemOf(r) : null;
}

export function itemBySlot(db: DatabaseSync, slot: string): LibraryItem | null {
  const r = db.prepare('SELECT * FROM library_items WHERE slot = ?').get(slot) as ItemRow | undefined;
  return r ? itemOf(r) : null;
}

export function setItemStatus(db: DatabaseSync, id: number, status: 'dismissed' | 'dropped'): void {
  db.prepare('UPDATE library_items SET status = ? WHERE id = ?').run(status, id);
}

export function versionsOf(db: DatabaseSync, itemId: number): LibraryVersion[] {
  return (db.prepare('SELECT * FROM library_versions WHERE item_id = ? ORDER BY version').all(itemId) as VersionRow[]).map(versionOf);
}

export function latestVersion(db: DatabaseSync, itemId: number): LibraryVersion | null {
  const r = db.prepare('SELECT * FROM library_versions WHERE item_id = ? ORDER BY version DESC LIMIT 1').get(itemId) as VersionRow | undefined;
  return r ? versionOf(r) : null;
}

export function getVersion(db: DatabaseSync, id: number): LibraryVersion | null {
  const r = db.prepare('SELECT * FROM library_versions WHERE id = ?').get(id) as VersionRow | undefined;
  return r ? versionOf(r) : null;
}

/** Keys whose values are fixed vocabulary (ids, kinds, tree keys), not text a person or the model wrote. */
const NOT_PROSE = new Set(['format', 'id', 'language', 'kind', 'tags', 'skills', 'objectiveId', 'support', 'grading', 'figure']);
function proseOf(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) proseOf(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!NOT_PROSE.has(k)) proseOf(x, out);
  return out;
}

function problemsOf(kind: LibraryKind, file: unknown, master: MasterTree): string[] {
  return kind === 'homework' ? homeworkProblems(file, master) : gameProblems(file, master);
}

/** One write per item at a time, per database: version numbers come from the rows, so two saves must not overlap. */
const chains = new WeakMap<DatabaseSync, Map<number, Promise<unknown>>>();
function serialized<T>(db: DatabaseSync, itemId: number, fn: () => Promise<T>): Promise<T> {
  let map = chains.get(db);
  if (!map) chains.set(db, (map = new Map()));
  const prev = map.get(itemId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  map.set(itemId, tail);
  tail.then(() => { if (map.get(itemId) === tail) map.delete(itemId); });
  return next;
}

export function writeVersion(
  deps: Deps, itemId: number, build: (meta: { id: string; version: number }) => LibraryFile,
  o: { savedByTutorId: number | null; names: { firstName: string; lastName: string } | null },
): Promise<LibraryVersion> {
  const { db, drive, master, now } = deps;
  return serialized(db, itemId, async () => {
    const item = getItem(db, itemId);
    if (!item) throw new Error(`no library item ${itemId}`);
    const top = db.prepare('SELECT MAX(version) AS v FROM library_versions WHERE item_id = ?').get(itemId) as { v: number | null };
    const version = Number(top.v ?? 0) + 1;
    const file = build({ id: item.code, version });
    const problems = problemsOf(item.kind, file, master);
    if (problems.length) throw new InvalidLibraryFileError(problems);
    const bytes = serializeLibraryFile(file);
    if (o.names && proseOf(file).some(text => personalNameFound(text, o.names!))) throw new PersonalDetailsError();

    const folder = libraryItemFolder(item.kind, item.code);
    await ensureFolders(db, drive, [folder], now);
    const leftovers = db.prepare(`SELECT id FROM drive_files WHERE folder_key = ? AND trashed_at IS NULL
      AND id NOT IN (SELECT file_id FROM library_versions) ORDER BY id`).all(folder.key) as { id: number }[];
    for (const l of leftovers) await trashStoredFile(db, drive, Number(l.id), now);

    const base = item.kind === 'homework' ? 'homework' : 'game';
    const stored = await storeFile(db, drive, {
      folderKey: folder.key, name: `${base}.v${version}.json`, kind: item.kind === 'homework' ? 'homework-version' : 'game-version',
      mimeType: 'application/json', bytes, studentId: null,
    }, now);
    const title = file.format === 'meabeclick.homework' ? file.title : file.content.title;
    const questionCount = file.format === 'meabeclick.homework' ? file.questions.length : file.kind === 'cards' ? file.content.cards.length : null;
    const at = now.toISOString();
    const id = inTransaction(db, () => {
      const r = db.prepare(`INSERT INTO library_versions (item_id, version, file_id, sha256, title, tags, question_count, saved_by_tutor_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(itemId, version, stored.id, stored.sha256, title, JSON.stringify(file.tags), questionCount, o.savedByTutorId, at);
      db.prepare('INSERT OR IGNORE INTO game_copies (sha256, content, created_at) VALUES (?, ?, ?)').run(stored.sha256, new TextDecoder().decode(bytes), at);
      return Number(r.lastInsertRowid);
    });
    return getVersion(db, id)!;
  });
}

/** Records who approved the version. False when it was already approved: an approval is given once. */
export function approveVersion(db: DatabaseSync, versionId: number, by: Approver, now: Date): boolean {
  const r = db.prepare(`UPDATE library_versions SET approved_at = ?, approved_by_tutor_id = ?, approved_by_system = ?
    WHERE id = ? AND approved_at IS NULL`).run(now.toISOString(), by.kind === 'tutor' ? by.tutorId : null, by.kind === 'system' ? 1 : 0, versionId);
  return Number(r.changes) === 1;
}

async function readChecked(deps: Deps, versionId: number): Promise<{ file: LibraryFile; text: string; version: LibraryVersion }> {
  const version = getVersion(deps.db, versionId);
  if (!version) throw new Error(`no library version ${versionId}`);
  const item = getItem(deps.db, version.itemId)!;
  const { bytes } = await readStoredFile(deps.db, deps.drive, version.fileId, deps.now);
  const text = new TextDecoder().decode(bytes);
  let file: unknown;
  try { file = JSON.parse(text); } catch { throw new InvalidLibraryFileError(['the file is not JSON']); }
  const problems = problemsOf(item.kind, file, deps.master);
  if (problems.length) throw new InvalidLibraryFileError(problems);
  return { file: file as LibraryFile, text, version };
}

/** The version's file from Drive, checked against its fingerprint (an IntegrityError otherwise) and validated again. */
export async function readVersion(deps: Deps, versionId: number): Promise<LibraryFile> {
  return (await readChecked(deps, versionId)).file;
}

/**
 * A game version, from its copy when the copy matches the fingerprint; otherwise from Drive, repairing the copy.
 * Null when neither gives a checked file, or when the version holds flashcards.
 */
export async function loadGame(deps: LoadDeps, versionId: number): Promise<GameFile | null> {
  const file = await loadAny(deps, versionId);
  return file?.kind === 'cards' ? null : file;
}

/** The same for flashcards. */
export async function loadCards(deps: LoadDeps, versionId: number): Promise<CardsFile | null> {
  const file = await loadAny(deps, versionId);
  return file?.kind === 'cards' ? file : null;
}

type LoadDeps = { db: DatabaseSync; drive: DriveApi | null; master: MasterTree; now: Date };
async function loadAny(deps: LoadDeps, versionId: number): Promise<GameFile | CardsFile | null> {
  const { db } = deps;
  const version = getVersion(db, versionId);
  if (!version || getItem(db, version.itemId)?.kind !== 'game') return null;
  const copy = db.prepare('SELECT content FROM game_copies WHERE sha256 = ?').get(version.sha256) as { content: string } | undefined;
  if (copy && sha256Hex(new TextEncoder().encode(copy.content)) === version.sha256) {
    try {
      return JSON.parse(copy.content) as GameFile | CardsFile;
    } catch { /* fall through to Drive */ }
  }
  if (!deps.drive) return null;
  try {
    const { file, text } = await readChecked({ ...deps, drive: deps.drive }, versionId);
    db.prepare(`INSERT INTO game_copies (sha256, content, created_at) VALUES (?, ?, ?)
      ON CONFLICT(sha256) DO UPDATE SET content = excluded.content`).run(version.sha256, text, deps.now.toISOString());
    return file as GameFile | CardsFile;
  } catch (e) {
    if (e instanceof IntegrityError || e instanceof DriveError || e instanceof InvalidLibraryFileError) return null;
    throw e;
  }
}
