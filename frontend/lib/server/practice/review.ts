/**
 * The tutor's review of a homework draft: read it, edit or delete questions, approve one exact version, or dismiss
 * it. Every save that changes the questions writes a new immutable version; approval assigns that version to the
 * student it was made for. An approved homework is locked: the student always sees exactly the approved version.
 */
import type { DatabaseSync } from 'node:sqlite';
import { oneAtATime } from '../one-at-a-time.ts';
import type { MasterTree } from '../../tree/master.ts';
import { HOMEWORK_LIMITS, mathTextProblem, type HomeworkFile } from '../../practice/formats.ts';
import { personalNameFound } from '../../practice/personal.ts';
import { getStudent, type Tutor } from '../accounts.ts';
import type { DriveApi } from '../drive/api.ts';
import { IntegrityError } from '../drive/files.ts';
import { teaches } from '../files/serve.ts';
import {
  getItem, InvalidLibraryFileError, latestVersion, readVersion, writeVersion, type LibraryItem, type LibraryVersion,
} from '../library/store.ts';
import { inTransaction } from '../db.ts';
import { publish } from './game-job.ts';
import { queueHomeworkMails } from './homework-mail.ts';

export interface HomeworkEdit { baseVersion: number; questions: { id: string; prompt: string }[]; approve: boolean }
export type EditErrorCode = 'empty' | 'long' | 'math' | 'personal' | 'none' | 'unknown-question';
export type SaveHomeworkResult =
  | { kind: 'saved'; version: number; approved: boolean }
  | { kind: 'invalid'; errors: { questionId: string | null; code: EditErrorCode }[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'stale' | 'approved' | 'dismissed' | 'drive' | 'unreadable' };

type Deps = { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date };

const PROMPT_PARSE_MAX = 20_000;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The JSON body (text or parsed); null on any bad shape or more than 8 questions. Prompt rules are checked on save. */
export function parseHomeworkEdit(raw: unknown): HomeworkEdit | null {
  let v = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return null; }
  }
  if (!isObject(v)) return null;
  const { baseVersion, questions, approve } = v;
  if (!Number.isInteger(baseVersion) || (baseVersion as number) < 1 || typeof approve !== 'boolean') return null;
  if (!Array.isArray(questions) || questions.length > HOMEWORK_LIMITS.maxQuestions) return null;
  const out: HomeworkEdit['questions'] = [];
  for (const q of questions) {
    if (!isObject(q) || typeof q.id !== 'string' || q.id.length > 10 || typeof q.prompt !== 'string' || q.prompt.length > PROMPT_PARSE_MAX) return null;
    out.push({ id: q.id, prompt: q.prompt });
  }
  return { baseVersion: baseVersion as number, questions: out, approve };
}

/** A homework item the tutor may review: one of their students (or one they have a lesson with), or any for the owner. */
export function canReview(db: DatabaseSync, tutor: Tutor, item: LibraryItem): boolean {
  if (item.kind !== 'homework') return false;
  if (tutor.role === 'owner') return true;
  return item.studentId !== null && teaches(db, tutor.id, item.studentId);
}

type Loaded = { item: LibraryItem; latest: LibraryVersion; file: HomeworkFile };

async function load(deps: Deps, tutor: Tutor, itemId: number, o: { dismissed: 'refuse' | 'show' } = { dismissed: 'refuse' }):
  Promise<Loaded | 'not-found' | 'forbidden' | 'dismissed' | 'drive' | 'unreadable'> {
  const item = Number.isInteger(itemId) ? getItem(deps.db, itemId) : null;
  if (!item || item.kind !== 'homework') return 'not-found';
  if (!canReview(deps.db, tutor, item)) return 'forbidden';
  const latest = latestVersion(deps.db, item.id);
  if (!latest) return 'not-found';
  if (item.status === 'dismissed' && o.dismissed === 'refuse') return 'dismissed';
  const api = deps.drive();
  if (!api) return 'drive';
  try {
    const file = await readVersion({ db: deps.db, drive: api, master: deps.master, now: deps.now() }, latest.id);
    return { item, latest, file: file as HomeworkFile };
  } catch (e) {
    if (e instanceof IntegrityError || e instanceof InvalidLibraryFileError) return 'unreadable';
    throw e;
  }
}

function editErrors(edit: HomeworkEdit, file: HomeworkFile, names: { firstName: string; lastName: string } | null): { questionId: string | null; code: EditErrorCode }[] {
  const errors: { questionId: string | null; code: EditErrorCode }[] = [];
  const ids = file.questions.map(q => q.id);
  let at = 0;
  for (const q of edit.questions) {
    const i = ids.indexOf(q.id, at);
    if (i < 0) errors.push({ questionId: q.id, code: 'unknown-question' });
    else at = i + 1;
  }
  if (edit.questions.length === 0) errors.push({ questionId: null, code: 'none' });
  for (const q of edit.questions) {
    const problem = mathTextProblem(q.prompt, HOMEWORK_LIMITS.promptMax);
    if (problem) errors.push({ questionId: q.id, code: problem });
    else if (names && personalNameFound(q.prompt, names)) errors.push({ questionId: q.id, code: 'personal' });
  }
  return errors;
}

const sameAs = (edit: HomeworkEdit, file: HomeworkFile) =>
  edit.questions.length === file.questions.length && edit.questions.every((q, i) => q.id === file.questions[i].id && q.prompt === file.questions[i].prompt);

/** One save per item at a time: a double click or two tabs must re-check against the version the first one wrote. */
export function saveHomework(deps: Deps, a: { tutor: Tutor; itemId: number; edit: HomeworkEdit }): Promise<SaveHomeworkResult> {
  return oneAtATime(deps.db, `homework-save:${a.itemId}`, () => saveOnce(deps, a));
}

async function saveOnce(deps: Deps, a: { tutor: Tutor; itemId: number; edit: HomeworkEdit }): Promise<SaveHomeworkResult> {
  const loaded = await load(deps, a.tutor, a.itemId);
  if (typeof loaded === 'string') return { kind: 'refused', code: loaded };
  const { item, latest, file } = loaded;
  const approved = latest.approvedAt !== null;
  const now = deps.now();
  const publishIt = (versionId: number) => {
    if (item.studentId === null) throw new Error(`homework item ${item.id} has no student`);
    const studentId = item.studentId;
    inTransaction(deps.db, () => {
      if (publish(deps.db, versionId, { studentId, reportId: item.reportId }, now, { kind: 'tutor', tutorId: a.tutor.id })) queueHomeworkMails(deps.db, { studentId, versionId }, now);
    });
  };

  // Nothing changed: no new version. A second click on approve writes nothing.
  if (sameAs(a.edit, file)) {
    if (a.edit.approve && !approved) publishIt(latest.id);
    return { kind: 'saved', version: latest.version, approved: approved || a.edit.approve };
  }
  if (approved) return { kind: 'refused', code: 'approved' };
  if (a.edit.baseVersion !== latest.version) return { kind: 'refused', code: 'stale' };

  const student = item.studentId === null ? null : getStudent(deps.db, item.studentId);
  const names = student ? { firstName: student.firstName, lastName: student.lastName } : null;
  const errors = editErrors(a.edit, file, names);
  if (errors.length) return { kind: 'invalid', errors };

  const api = deps.drive();
  if (!api) return { kind: 'refused', code: 'drive' };
  const old = new Map(file.questions.map(q => [q.id, q]));
  const v = await writeVersion({ db: deps.db, drive: api, master: deps.master, now }, item.id, meta => ({
    ...file, id: meta.id, version: meta.version,
    questions: a.edit.questions.map(q => ({ ...old.get(q.id)!, prompt: q.prompt })),
  }), { savedByTutorId: a.tutor.id, names });
  if (a.edit.approve) publishIt(v.id);
  return { kind: 'saved', version: v.version, approved: a.edit.approve };
}

/** Only before approval. */
export function dismissHomework(db: DatabaseSync, tutor: Tutor, itemId: number): boolean {
  const item = Number.isInteger(itemId) ? getItem(db, itemId) : null;
  if (!item || !canReview(db, tutor, item) || item.status !== 'active') return false;
  if (db.prepare('SELECT 1 FROM library_versions WHERE item_id = ? AND approved_at IS NOT NULL').get(item.id)) return false;
  db.prepare("UPDATE library_items SET status = 'dismissed' WHERE id = ? AND status = 'active'").run(item.id);
  return true;
}

export interface HomeworkReviewView {
  itemId: number; code: string; studentName: string; lessonStart: string | null; version: number;
  approved: boolean; status: 'active' | 'dismissed' | 'dropped'; title: string;
  questions: { id: string; number: number; prompt: string; skills: { key: string; title: string }[] }[];
}

export async function homeworkReviewView(deps: Deps, tutor: Tutor, itemId: number): Promise<HomeworkReviewView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'> {
  // A dismissed item is still shown, read-only, so the page can say it was dismissed.
  const loaded = await load(deps, tutor, itemId, { dismissed: 'show' });
  if (loaded === 'dismissed') return 'not-found';
  if (typeof loaded === 'string') return loaded;
  const { latest, file } = loaded;
  const titles = new Map(deps.master.topics.flatMap(t => t.skills.map(s => [s.key, s.title] as const)));
  const student = loaded.item.studentId === null ? null : getStudent(deps.db, loaded.item.studentId);
  const booking = loaded.item.bookingId === null ? undefined
    : deps.db.prepare('SELECT start FROM bookings WHERE id = ?').get(loaded.item.bookingId) as { start: string } | undefined;
  return {
    itemId: loaded.item.id, code: loaded.item.code, studentName: student ? `${student.firstName} ${student.lastName}` : '',
    lessonStart: booking?.start ?? null, version: latest.version, approved: latest.approvedAt !== null, status: loaded.item.status,
    title: file.title,
    questions: file.questions.map((q, i) => ({
      id: q.id, number: i + 1, prompt: q.prompt, skills: q.skills.map(key => ({ key, title: titles.get(key) ?? key })),
    })),
  };
}

