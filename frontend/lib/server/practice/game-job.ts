/**
 * The game jobs. 'report.games' (queued by plan 4 when a report is filed) only chooses the skills and queues one
 * 'practice.game' job per skill, so each model call fits in one lease. 'practice.game' generates the game, checks it,
 * writes it to the library and publishes it to the student: the system is the approver.
 *
 * Bad content is retried up to GENERATION_ATTEMPTS times with the refusal reasons, then dropped with a tutor notice.
 * A model or Drive outage throws, so the queue retries the job later. A retry after a crash finds the version it
 * already wrote and publishes that one; nothing is published twice.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterSkill, MasterTopic, MasterTree } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import { GAME_OBJECTIVE, playableProblems, type Difficulty, type GameFile, type LibraryFile } from '../../practice/formats.ts';
import { getStudent, type Student } from '../accounts.ts';
import type { StructuredModel } from '../ai/codex.ts';
import { ModelError } from '../ai/engine.ts';
import { inTransaction } from '../db.ts';
import type { DriveApi } from '../drive/api.ts';
import { enqueueJob } from '../jobs/queue.ts';
import type { JobHandler } from '../jobs/runner.ts';
import {
  approveVersion, ensureItem, InvalidLibraryFileError, itemBySlot, latestVersion, loadGame, PersonalDetailsError,
  setItemStatus, writeVersion, type LibraryItem,
} from '../library/store.ts';
import { JobError } from '../reports/notes-job.ts';
import { readStudentTree, type StudentTree } from '../tree-store.ts';
import { assign } from './assignments.ts';
import { fillPrompt, GAME_OUTPUT_SCHEMA, GAME_PROMPT, problemsBlock } from './prompts.ts';
import { gameSkills, openGameSkills, reportMarks } from './selection.ts';

export const GENERATION_ATTEMPTS = 3, MODEL_TIMEOUT_MS = 160_000;
export interface PracticeJobDeps { master: MasterTree; drive: () => DriveApi | null; model: StructuredModel }

export interface ReportContext { reportId: number; bookingId: number; student: Student; tree: StudentTree }

/** The report, its student and the student's tree; a JobError when the report is gone. */
export function reportContext(db: DatabaseSync, master: MasterTree, payload: unknown): ReportContext {
  const reportId = Number((payload as { reportId?: unknown } | null)?.reportId);
  const r = (Number.isInteger(reportId) ? db.prepare('SELECT id, booking_id, student_id FROM lesson_reports WHERE id = ?').get(reportId) : undefined) as
    { id: number; booking_id: number; student_id: number } | undefined;
  if (!r) throw new JobError('report-missing');
  const student = getStudent(db, Number(r.student_id));
  if (!student) throw new JobError('report-missing');
  return { reportId: Number(r.id), bookingId: Number(r.booking_id), student, tree: readStudentTree(db, student.id, master) };
}

export function findSkill(master: MasterTree, key: string): { skill: MasterSkill; topic: MasterTopic } | null {
  for (const topic of master.topics) for (const skill of topic.skills) if (skill.key === key) return { skill, topic };
  return null;
}

export const hasNotice = (db: DatabaseSync, slot: string) => !!db.prepare('SELECT 1 FROM practice_notices WHERE slot = ?').get(slot);

export function dropWithNotice(db: DatabaseSync, item: LibraryItem, n: { kind: 'game-dropped' | 'homework-dropped'; studentId: number; reportId: number; nodeKey: string | null }, now: Date): void {
  inTransaction(db, () => {
    setItemStatus(db, item.id, 'dropped');
    db.prepare(`INSERT OR IGNORE INTO practice_notices (slot, kind, student_id, report_id, node_key, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(item.slot, n.kind, n.studentId, n.reportId, n.nodeKey, now.toISOString());
  });
}

/** A model answer that is not even the schema's shape. */
export class ShapeError extends InvalidLibraryFileError {}

/**
 * Up to GENERATION_ATTEMPTS model calls. Each answer is built into a file and written through writeVersion;
 * invalid content (or content naming the student) is retried with its reasons. Returns the written version's id,
 * or null after the last invalid attempt. Outages throw.
 */
export async function generateVersion(o: {
  db: DatabaseSync; master: MasterTree; drive: DriveApi; model: StructuredModel; now: () => Date; item: LibraryItem; student: Student;
  prompt: (problems: string) => string; schema: Record<string, unknown>;
  build: (answer: unknown, meta: { id: string; version: number }) => LibraryFile;
  check?: (file: LibraryFile) => string[];
}): Promise<number | null> {
  let problems: string[] = [];
  for (let attempt = 1; attempt <= GENERATION_ATTEMPTS; attempt++) {
    try {
      const answer = await o.model.generate({ prompt: o.prompt(problemsBlock(problems)), schema: o.schema, timeoutMs: MODEL_TIMEOUT_MS });
      const extra = o.check?.(o.build(answer, { id: o.item.code, version: 1 })) ?? [];
      if (extra.length) throw new InvalidLibraryFileError(extra);
      const v = await writeVersion({ db: o.db, drive: o.drive, master: o.master, now: o.now() }, o.item.id, meta => o.build(answer, meta),
        { savedByTutorId: null, names: { firstName: o.student.firstName, lastName: o.student.lastName } });
      return v.id;
    } catch (e) {
      if (e instanceof PersonalDetailsError) problems = ['personal-details'];
      else if (e instanceof InvalidLibraryFileError) problems = e.problems.slice(0, 20);
      else if (e instanceof ModelError && (e.kind === 'bad-output' || e.kind === 'no-output')) problems = ['bad-output'];
      else throw e;
    }
  }
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The game file for a model answer: rounds get ids r1…rN and the fixed quiz fields. */
function gameFile(answer: unknown, meta: { id: string; version: number }, a: { master: MasterTree; skill: string; topic: string; tree: StudentTree }): GameFile {
  if (!isObject(answer) || !Array.isArray(answer.rounds)) throw new ShapeError(['the answer does not match the schema']);
  const rounds = answer.rounds.map((raw, i) => {
    const r = isObject(raw) ? raw : {};
    const c = isObject(r.check) ? r.check : {};
    return {
      id: `r${i + 1}`, title: r.title, prompt: r.prompt, givens: r.givens, objectiveId: GAME_OBJECTIVE, support: 'independent', grading: 'checked',
      model: null, check: { kind: c.kind, answer: c.answer, options: c.options }, hints: r.hints, solution: r.solution,
      success: r.success, retry: r.retry, difficulty: r.difficulty,
    };
  }) as unknown as GameFile['content']['rounds'];
  const levels = rounds.map(r => Number(r.difficulty));
  const difficulty = Math.min(3, Math.max(1, Math.round(levels.reduce((x, y) => x + y, 0) / Math.max(1, levels.length)))) as Difficulty;
  const scope = a.tree.scope;
  return {
    format: 'meabeclick.game', formatVersion: 1, id: meta.id, version: meta.version, language: 'he', masterTreeVersion: a.master.version,
    tags: { topics: [a.topic], skills: [a.skill], grade: scope.grade, levels: scope.grade >= 10 ? [...scope.levels] : [], difficulty, kind: 'quiz' },
    kind: 'quiz', content: { title: answer.title as string, intro: answer.intro as string, rounds },
  };
}

export function reportGamesHandler(deps: PracticeJobDeps): JobHandler {
  return async (job, { db, now }) => {
    const ctx = reportContext(db, deps.master, job.payload);
    const skills = gameSkills(deps.master, ctx.tree, reportMarks(db, ctx.reportId), openGameSkills(db, ctx.student.id));
    for (const skillKey of skills) {
      enqueueJob(db, {
        kind: 'practice.game', key: `report:${ctx.reportId}:game:${skillKey}`, studentId: ctx.student.id,
        payload: { reportId: ctx.reportId, skillKey },
      }, now());
    }
  };
}

/** Approves the version and assigns it; false, writing nothing, when any version of its item is already approved. */
export function publish(db: DatabaseSync, versionId: number, a: { studentId: number; reportId: number | null }, now: Date, by: Parameters<typeof approveVersion>[2]): boolean {
  return inTransaction(db, () => {
    const other = db.prepare(`SELECT 1 FROM library_versions o JOIN library_versions v ON v.item_id = o.item_id
      WHERE v.id = ? AND o.approved_at IS NOT NULL`).get(versionId);
    if (other || !approveVersion(db, versionId, by, now)) return false;
    assign(db, { studentId: a.studentId, versionId, reportId: a.reportId }, now);
    return true;
  });
}

/**
 * Makes one library game for a report's slot and publishes it, once: nothing when it is already published or dropped.
 * A crash after the upload left a version unpublished: that one is published instead of generating another.
 */
export async function makeAndPublish(deps: PracticeJobDeps, { db, now }: { db: DatabaseSync; now: () => Date }, ctx: ReportContext, o: {
  slot: string; nodeKey: string | null; reusable: (drive: DriveApi, versionId: number) => Promise<boolean>;
  generate: (drive: DriveApi, item: LibraryItem) => Promise<number | null>;
}): Promise<void> {
  if (hasNotice(db, o.slot)) return;
  const existing = itemBySlot(db, o.slot);
  const done = existing && db.prepare(`SELECT 1 FROM library_versions v JOIN assignments a ON a.version_id = v.id
    WHERE v.item_id = ? AND v.approved_at IS NOT NULL`).get(existing.id);
  if (done || existing?.status === 'dropped') return;

  const api = deps.drive();
  if (!api) throw new JobError('drive-unavailable');
  const item = ensureItem(db, { kind: 'game', slot: o.slot, studentId: ctx.student.id, bookingId: ctx.bookingId, reportId: ctx.reportId }, now());
  const last = latestVersion(db, item.id);
  const versionId = last && await o.reusable(api, last.id) ? last.id : await o.generate(api, item);
  if (versionId === null) {
    dropWithNotice(db, item, { kind: 'game-dropped', studentId: ctx.student.id, reportId: ctx.reportId, nodeKey: o.nodeKey }, now());
    return;
  }
  publish(db, versionId, { studentId: ctx.student.id, reportId: ctx.reportId }, now(), { kind: 'system' });
}

export function practiceGameHandler(deps: PracticeJobDeps): JobHandler {
  return async (job, { db, now }) => {
    const skillKey = String((job.payload as { skillKey?: unknown } | null)?.skillKey ?? '');
    const ctx = reportContext(db, deps.master, job.payload);
    const found = findSkill(deps.master, skillKey);
    if (!found) throw new JobError('skill-missing');
    const values = {
      scope: scopeLabel(ctx.tree.scope), topic: found.topic.title, skill: found.skill.title,
      gloss: found.skill.gloss ? ` (${found.skill.gloss})` : '',
    };
    await makeAndPublish(deps, { db, now }, ctx, {
      slot: `report:${ctx.reportId}:game:${skillKey}`, nodeKey: skillKey,
      reusable: async (drive, versionId) => {
        const game = await loadGame({ db, drive, master: deps.master, now: now() }, versionId);
        return !!game && playableProblems(game).length === 0;
      },
      generate: (drive, item) => generateVersion({
        db, master: deps.master, drive, model: deps.model, now, item, student: ctx.student, schema: GAME_OUTPUT_SCHEMA,
        prompt: problems => fillPrompt(GAME_PROMPT, { ...values, problems }),
        build: (answer, meta) => gameFile(answer, meta, { master: deps.master, skill: skillKey, topic: found.topic.key, tree: ctx.tree }),
        check: file => playableProblems(file as GameFile),
      }),
    });
  };
}
