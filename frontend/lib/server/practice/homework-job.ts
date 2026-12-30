/**
 * The 'report.homework' job (queued by plan 4 when a report is filed): one homework draft per report, from the
 * report's marked skills. The draft waits in the tutor's review list; nothing is approved or assigned here.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import type { Difficulty, HomeworkFile, LibraryFile } from '../../practice/formats.ts';
import type { JobHandler } from '../jobs/runner.ts';
import { ensureItem, itemBySlot, latestVersion } from '../library/store.ts';
import { JobError } from '../reports/notes-job.ts';
import {
  dropWithNotice, findSkill, generateVersion, hasNotice, reportContext, ShapeError, type PracticeJobDeps, type ReportContext,
} from './game-job.ts';
import { fillPrompt, HOMEWORK_OUTPUT_SCHEMA, HOMEWORK_PROMPT } from './prompts.ts';
import { homeworkSkills, reportMarks } from './selection.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const topicsOf = (master: MasterTree, skills: string[]) => [...new Set(skills.map(k => findSkill(master, k)!.topic.key))];
/** The skills as a prompt lists them, one per line. */
export const skillLines = (master: MasterTree, skills: string[]) => skills.map(k => {
  const f = findSkill(master, k)!;
  return `- ${k}: ${f.skill.title}, in ${f.topic.title}`;
}).join('\n');

function homeworkFile(answer: unknown, meta: { id: string; version: number }, master: MasterTree, ctx: ReportContext, skills: string[]): HomeworkFile {
  if (!isObject(answer) || !Array.isArray(answer.questions)) throw new ShapeError(['the answer does not match the schema']);
  const questions = answer.questions.map((raw, i) => {
    const q = isObject(raw) ? raw : {};
    return { id: `q${i + 1}`, prompt: q.prompt as string, skills: Array.isArray(q.skills) ? [...new Set(q.skills as string[])] : [] };
  });
  const used = new Set(questions.flatMap(q => q.skills));
  const tagSkills = skills.filter(k => used.has(k));
  const topics = topicsOf(master, tagSkills);
  const scope = ctx.tree.scope;
  return {
    format: 'meabeclick.homework', formatVersion: 1, id: meta.id, version: meta.version, language: 'he', masterTreeVersion: master.version,
    tags: { topics, skills: tagSkills, grade: scope.grade, levels: scope.grade >= 10 ? [...scope.levels] : [], difficulty: answer.difficulty as Difficulty },
    title: answer.title as string, questions,
  };
}

/** A question that tests a skill outside the lesson's list is refused. */
function listProblems(file: LibraryFile, skills: string[]): string[] {
  if (file.format !== 'meabeclick.homework') return [];
  const allowed = new Set(skills);
  return file.questions.flatMap((q, i) => (q.skills.some(s => !allowed.has(s)) ? [`question ${i + 1} uses a skill that is not in the list`] : []));
}

const hasVersion = (db: DatabaseSync, itemId: number) => latestVersion(db, itemId) !== null;

export function reportHomeworkHandler(deps: PracticeJobDeps): JobHandler {
  return async (job, { db, now }) => {
    const ctx = reportContext(db, deps.master, job.payload);
    const slot = `report:${ctx.reportId}:homework`;
    const existing = itemBySlot(db, slot);
    if (hasNotice(db, slot) || (existing && (hasVersion(db, existing.id) || existing.status !== 'active'))) return;
    const skills = homeworkSkills(deps.master, ctx.tree, reportMarks(db, ctx.reportId));
    if (skills.length === 0) return;
    const api = deps.drive();
    if (!api) throw new JobError('drive-unavailable');

    const item = ensureItem(db, { kind: 'homework', slot, studentId: ctx.student.id, bookingId: ctx.bookingId, reportId: ctx.reportId }, now());
    const versionId = await generateVersion({
      db, master: deps.master, drive: api, model: deps.model, now, item, student: ctx.student, schema: HOMEWORK_OUTPUT_SCHEMA,
      prompt: problems => fillPrompt(HOMEWORK_PROMPT, { scope: scopeLabel(ctx.tree.scope), skills: skillLines(deps.master, skills), problems }),
      build: (answer, meta) => homeworkFile(answer, meta, deps.master, ctx, skills),
      check: file => listProblems(file, skills),
    });
    if (versionId === null) dropWithNotice(db, item, { kind: 'homework-dropped', studentId: ctx.student.id, reportId: ctx.reportId, nodeKey: null }, now());
  };
}
