/**
 * The student's homework answers: up to 5 photos or PDFs per question, sniffed from their bytes (HEIC becomes
 * JPEG on the server), stored in the student's own Drive folder. The student can remove and add files until they
 * submit; then the homework is locked for the tutor's marking.
 */
import type { DatabaseSync } from 'node:sqlite';
import { oneAtATime } from '../one-at-a-time.ts';
import type { MasterTree } from '../../tree/master.ts';
import type { HomeworkFile } from '../../practice/formats.ts';
import { getStudent } from '../accounts.ts';
import { allow } from '../auth/rate-limit.ts';
import { sniffBookingFile } from '../booking/sniff.ts';
import { DriveError, type DriveApi } from '../drive/api.ts';
import { IntegrityError, storeFile, trashStoredFile } from '../drive/files.ts';
import { ensureFolders } from '../drive/folders.ts';
import { answerFolders } from '../drive/layout.ts';
import { getItem, InvalidLibraryFileError, readVersion } from '../library/store.ts';
import { getAssignment, type Assignment, type AssignmentStatus } from './assignments.ts';

export const ANSWER_MAX_BYTES = 15 * 1024 * 1024, ANSWER_FILES_PER_QUESTION = 5, ANSWER_UPLOADS_PER_DAY = 100;
export type AnswerRefusal = 'not-found' | 'forbidden' | 'closed' | 'question' | 'type' | 'size' | 'empty' | 'count' | 'rate' | 'heic' | 'drive' | 'unreadable';
export interface AnswerDeps {
  db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; convertHeic: (bytes: Uint8Array) => Promise<Uint8Array>; now: () => Date;
}
export interface AnswerFileRow { id: number; questionId: string; seq: number; fileId: number; name: string; mimeType: string }

type Refused = { kind: 'refused'; code: AnswerRefusal };
const refused = (code: AnswerRefusal): Refused => ({ kind: 'refused', code });

/** The student's own homework assignment, or why not. */
export function homeworkAssignment(db: DatabaseSync, studentId: number, assignmentId: number): Assignment | 'not-found' | 'forbidden' {
  const a = Number.isInteger(assignmentId) ? getAssignment(db, assignmentId) : null;
  if (!a || a.kind !== 'homework') return 'not-found';
  return a.studentId === studentId ? a : 'forbidden';
}

/** The assignment's version file, checked against its fingerprint. */
export async function assignedHomework(deps: { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date }, a: Assignment):
  Promise<HomeworkFile | 'drive' | 'unreadable'> {
  const api = deps.drive();
  if (!api) return 'drive';
  try {
    return await readVersion({ db: deps.db, drive: api, master: deps.master, now: deps.now() }, a.versionId) as HomeworkFile;
  } catch (e) {
    if (e instanceof IntegrityError || e instanceof InvalidLibraryFileError) return 'unreadable';
    if (e instanceof DriveError) return 'drive';
    throw e;
  }
}

/** Current (not removed) answer files, by question number then seq. */
export function answerFiles(db: DatabaseSync, assignmentId: number): AnswerFileRow[] {
  return (db.prepare(`SELECT a.id, a.question_id, a.seq, a.file_id, f.name, f.mime_type FROM answer_files a JOIN drive_files f ON f.id = a.file_id
    WHERE a.assignment_id = ? AND a.removed_at IS NULL ORDER BY CAST(substr(a.question_id, 2) AS INTEGER), a.seq`).all(assignmentId) as
    { id: number; question_id: string; seq: number; file_id: number; name: string; mime_type: string }[])
    .map(r => ({ id: Number(r.id), questionId: r.question_id, seq: Number(r.seq), fileId: Number(r.file_id), name: r.name, mimeType: r.mime_type }));
}

/** Uploads, removals and the submit for one homework run one at a time, so two files never take one seq. */
const answersKey = (assignmentId: number) => `answers:${assignmentId}`;

export function addAnswerFile(deps: AnswerDeps, a: { studentId: number; assignmentId: number; questionId: string; bytes: Uint8Array }):
  Promise<{ kind: 'added'; file: AnswerFileRow } | Refused> {
  return oneAtATime(deps.db, answersKey(a.assignmentId), () => addOne(deps, a));
}

async function addOne(deps: AnswerDeps, a: { studentId: number; assignmentId: number; questionId: string; bytes: Uint8Array }):
  Promise<{ kind: 'added'; file: AnswerFileRow } | Refused> {
  const { db } = deps;
  const assignment = homeworkAssignment(db, a.studentId, a.assignmentId);
  if (typeof assignment === 'string') return refused(assignment);
  if (assignment.status !== 'open') return refused('closed');
  const file = await assignedHomework(deps, assignment);
  if (typeof file === 'string') return refused(file);
  const question = file.questions.find(q => q.id === a.questionId);
  if (!question) return refused('question');

  let bytes = a.bytes;
  if (bytes.byteLength === 0) return refused('empty');
  if (bytes.byteLength > ANSWER_MAX_BYTES) return refused('size');
  let sniffed = sniffBookingFile(bytes);
  if (!sniffed || !['jpeg', 'png', 'heic', 'pdf'].includes(sniffed.kind)) return refused('type');

  const current = db.prepare('SELECT COUNT(*) AS n FROM answer_files WHERE assignment_id = ? AND question_id = ? AND removed_at IS NULL')
    .get(assignment.id, question.id) as { n: number };
  if (Number(current.n) >= ANSWER_FILES_PER_QUESTION) return refused('count');
  const now = deps.now();
  if (!allow(db, `answer:${a.studentId}`, ANSWER_UPLOADS_PER_DAY, 86_400_000, now)) return refused('rate');

  if (sniffed.kind === 'heic') {
    // Rare: the page does not offer HEIC, so iPhones convert on the phone. Decoding is slow and memory-heavy,
    // so the server converts one photo at a time across the whole app.
    const heic = bytes;
    try {
      bytes = await oneAtATime(db, 'heic-convert', () => deps.convertHeic(heic));
    } catch {
      return refused('heic');
    }
    sniffed = sniffBookingFile(bytes);
    if (sniffed?.kind !== 'jpeg') return refused('heic');
    if (bytes.byteLength > ANSWER_MAX_BYTES) return refused('size');
  }

  const api = deps.drive();
  if (!api) return refused('drive');
  const student = getStudent(db, assignment.studentId)!;
  const item = getItem(db, assignment.itemId)!;
  const top = db.prepare('SELECT MAX(seq) AS s FROM answer_files WHERE assignment_id = ? AND question_id = ?').get(assignment.id, question.id) as { s: number | null };
  const seq = Number(top.s ?? 0) + 1;
  const name = `q${question.id.slice(1)}-${seq}.${sniffed.extension}`;
  try {
    const folders = answerFolders({ id: student.id, firstName: student.firstName, lastName: student.lastName }, item.code);
    await ensureFolders(db, api, folders, now);
    const stored = await storeFile(db, api, {
      folderKey: folders.at(-1)!.key, name, kind: 'answer-file', mimeType: sniffed.mime, bytes, studentId: student.id,
    }, now);
    const id = Number(db.prepare('INSERT INTO answer_files (assignment_id, question_id, seq, file_id, added_at) VALUES (?, ?, ?, ?, ?)')
      .run(assignment.id, question.id, seq, stored.id, now.toISOString()).lastInsertRowid);
    return { kind: 'added', file: { id, questionId: question.id, seq, fileId: stored.id, name, mimeType: sniffed.mime } };
  } catch (e) {
    if (e instanceof DriveError) return refused('drive');
    throw e;
  }
}

export async function removeAnswerFile(deps: AnswerDeps, a: { studentId: number; assignmentId: number; answerFileId: number }):
  Promise<'removed' | 'not-found' | 'forbidden' | 'closed'> {
  const { db } = deps;
  const assignment = homeworkAssignment(db, a.studentId, a.assignmentId);
  if (typeof assignment === 'string') return assignment;
  if (assignment.status !== 'open') return 'closed';
  const row = (Number.isInteger(a.answerFileId) ? db.prepare('SELECT file_id FROM answer_files WHERE id = ? AND assignment_id = ? AND removed_at IS NULL')
    .get(a.answerFileId, assignment.id) : undefined) as { file_id: number } | undefined;
  if (!row) return 'not-found';
  const now = deps.now();
  db.prepare('UPDATE answer_files SET removed_at = ? WHERE id = ?').run(now.toISOString(), a.answerFileId);
  const api = deps.drive();
  if (api) {
    await trashStoredFile(db, api, Number(row.file_id), now).catch((e: unknown) => {
      console.error(`practice: could not trash a removed answer file: ${(e as { code?: string }).code ?? 'error'}`);
    });
  }
  return 'removed';
}

/** Waits for any upload still running for this homework, so a photo in flight is part of what is submitted. */
export function submitHomework(deps: { db: DatabaseSync; now: () => Date }, a: { studentId: number; assignmentId: number }):
  Promise<'submitted' | 'empty' | 'not-found' | 'forbidden' | 'closed'> {
  return oneAtATime(deps.db, answersKey(a.assignmentId), async () => submitNow(deps, a));
}

function submitNow(deps: { db: DatabaseSync; now: () => Date }, a: { studentId: number; assignmentId: number }):
  'submitted' | 'empty' | 'not-found' | 'forbidden' | 'closed' {
  const { db } = deps;
  const assignment = homeworkAssignment(db, a.studentId, a.assignmentId);
  if (typeof assignment === 'string') return assignment;
  if (assignment.status !== 'open') return 'closed';
  if (answerFiles(db, assignment.id).length === 0) return 'empty';
  const r = db.prepare("UPDATE assignments SET status = 'submitted', submitted_at = ? WHERE id = ? AND status = 'open'").run(deps.now().toISOString(), assignment.id);
  return Number(r.changes) === 1 ? 'submitted' : 'closed';
}

export interface HomeworkPageView {
  assignmentId: number; title: string; lessonStart: string | null; status: AssignmentStatus;
  questions: { id: string; number: number; prompt: string; files: AnswerFileRow[]; mark: null | { mark: 'correct' | 'partly' | 'wrong'; comment: string } }[];
}

/** The latest mark per question. */
export function marksOf(db: DatabaseSync, assignmentId: number): Map<string, { mark: 'correct' | 'partly' | 'wrong'; comment: string }> {
  const out = new Map<string, { mark: 'correct' | 'partly' | 'wrong'; comment: string }>();
  for (const r of db.prepare('SELECT question_id, mark, comment FROM homework_marks WHERE assignment_id = ? ORDER BY id').all(assignmentId) as
    { question_id: string; mark: 'correct' | 'partly' | 'wrong'; comment: string }[]) out.set(r.question_id, { mark: r.mark, comment: r.comment });
  return out;
}

export function lessonStartOf(db: DatabaseSync, bookingId: number | null): string | null {
  if (bookingId === null) return null;
  const b = db.prepare('SELECT start FROM bookings WHERE id = ?').get(bookingId) as { start: string } | undefined;
  return b?.start ?? null;
}

/** Marks and comments only once the whole homework is marked. */
export async function homeworkPageView(deps: AnswerDeps, studentId: number, assignmentId: number):
  Promise<HomeworkPageView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'> {
  const assignment = homeworkAssignment(deps.db, studentId, assignmentId);
  if (typeof assignment === 'string') return assignment;
  const file = await assignedHomework(deps, assignment);
  if (typeof file === 'string') return file;
  const files = answerFiles(deps.db, assignment.id);
  const marks = assignment.status === 'marked' ? marksOf(deps.db, assignment.id) : new Map();
  const item = getItem(deps.db, assignment.itemId)!;
  return {
    assignmentId: assignment.id, title: file.title, lessonStart: lessonStartOf(deps.db, item.bookingId), status: assignment.status,
    questions: file.questions.map((q, i) => ({
      id: q.id, number: i + 1, prompt: q.prompt, files: files.filter(f => f.questionId === q.id), mark: marks.get(q.id) ?? null,
    })),
  };
}
