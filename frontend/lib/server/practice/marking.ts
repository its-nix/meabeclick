/**
 * The tutor marks each answered question correct, partly or wrong, with an optional comment. A new or changed mark
 * writes a tree event for each of the question's skills in the student's scope: correct → green, partly → yellow,
 * wrong → red. The homework is 'marked' once every answered question has a mark; only then does the student see them.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inScope } from '../../tree/colors.ts';
import { getStudent, type Tutor } from '../accounts.ts';
import { inTransaction } from '../db.ts';
import { getItem } from '../library/store.ts';
import { getAssignment, type AssignmentStatus } from './assignments.ts';
import { answerFiles, assignedHomework, type AnswerDeps, type AnswerFileRow } from './answers.ts';
import { canReview } from './review.ts';
import { readStudentTree, recordTreeEvents } from '../tree-store.ts';

export type Mark = 'correct' | 'partly' | 'wrong';
export const MARK_COLOR: Readonly<Record<Mark, 'green' | 'yellow' | 'red'>> = Object.freeze({ correct: 'green', partly: 'yellow', wrong: 'red' });
export const COMMENT_MAX = 500;
export interface MarkInput { questionId: string; mark: Mark; comment: string }

const COMMENT_PARSE_MAX = 5000;
const MARKS = new Set(['correct', 'partly', 'wrong']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** { marks: [...] } (text or parsed) or the list itself; null on a bad shape, a repeated question or an unknown mark. */
export function parseHomeworkMarks(raw: unknown): MarkInput[] | null {
  let v = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return null; }
  }
  if (isObject(v)) v = v.marks;
  if (!Array.isArray(v) || v.length > 8) return null;
  const seen = new Set<string>();
  const out: MarkInput[] = [];
  for (const m of v) {
    if (!isObject(m) || typeof m.questionId !== 'string' || m.questionId.length > 10 || seen.has(m.questionId)) return null;
    if (typeof m.mark !== 'string' || !MARKS.has(m.mark)) return null;
    const comment = m.comment ?? '';
    if (typeof comment !== 'string' || comment.length > COMMENT_PARSE_MAX) return null;
    seen.add(m.questionId);
    out.push({ questionId: m.questionId, mark: m.mark as Mark, comment });
  }
  return out;
}

export function latestMarks(db: DatabaseSync, assignmentId: number): Map<string, MarkInput> {
  const out = new Map<string, MarkInput>();
  for (const r of db.prepare('SELECT question_id, mark, comment FROM homework_marks WHERE assignment_id = ? ORDER BY id').all(assignmentId) as
    { question_id: string; mark: Mark; comment: string }[]) out.set(r.question_id, { questionId: r.question_id, mark: r.mark, comment: r.comment });
  return out;
}

export type SaveMarksResult =
  | { kind: 'saved'; remaining: number }
  | { kind: 'invalid'; errors: { questionId: string; code: 'unanswered' | 'unknown-question' | 'comment' }[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'not-submitted' | 'drive' | 'unreadable' };

function markable(db: DatabaseSync, tutor: Tutor, assignmentId: number) {
  const a = Number.isInteger(assignmentId) ? getAssignment(db, assignmentId) : null;
  if (!a || a.kind !== 'homework') return 'not-found' as const;
  const item = getItem(db, a.itemId);
  if (!item || !canReview(db, tutor, item)) return 'forbidden' as const;
  return a;
}

export async function saveMarks(deps: AnswerDeps, a: { tutor: Tutor; assignmentId: number; marks: MarkInput[] }): Promise<SaveMarksResult> {
  const { db, master } = deps;
  const assignment = markable(db, a.tutor, a.assignmentId);
  if (typeof assignment === 'string') return { kind: 'refused', code: assignment };
  if (assignment.status !== 'submitted' && assignment.status !== 'marked') return { kind: 'refused', code: 'not-submitted' };
  const file = await assignedHomework(deps, assignment);
  if (typeof file === 'string') return { kind: 'refused', code: file };

  const questions = new Map(file.questions.map(q => [q.id, q]));
  const answered = new Set(answerFiles(db, assignment.id).map(f => f.questionId));
  const errors: { questionId: string; code: 'unanswered' | 'unknown-question' | 'comment' }[] = [];
  const marks = a.marks.map(m => ({ ...m, comment: m.comment.trim() }));
  for (const m of marks) {
    if (!questions.has(m.questionId)) errors.push({ questionId: m.questionId, code: 'unknown-question' });
    else if (!answered.has(m.questionId)) errors.push({ questionId: m.questionId, code: 'unanswered' });
    if (m.comment.length > COMMENT_MAX) errors.push({ questionId: m.questionId, code: 'comment' });
  }
  if (errors.length) return { kind: 'invalid', errors };

  const now = deps.now();
  const at = now.toISOString();
  const skills = new Map(master.topics.flatMap(t => t.skills.map(s => [s.key, s] as const)));
  return inTransaction(db, () => {
    const before = latestMarks(db, assignment.id);
    const scope = readStudentTree(db, assignment.studentId, master).scope;
    for (const m of marks) {
      const last = before.get(m.questionId);
      if (last && last.mark === m.mark && last.comment === m.comment) continue;
      db.prepare('INSERT INTO homework_marks (assignment_id, question_id, mark, comment, tutor_id, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(assignment.id, m.questionId, m.mark, m.comment, a.tutor.id, at);
      if (last && last.mark === m.mark) continue;
      const events = questions.get(m.questionId)!.skills
        .filter(key => { const s = skills.get(key); return !!s && inScope(s, scope); })
        .map(key => ({ nodeKey: key, color: MARK_COLOR[m.mark], source: 'homework' as const, actorTutorId: a.tutor.id, ref: `homework:${assignment.id}:${m.questionId}`, at }));
      if (events.length) recordTreeEvents(db, assignment.studentId, master, events);
    }
    const after = latestMarks(db, assignment.id);
    const remaining = [...answered].filter(q => questions.has(q) && !after.has(q)).length;
    if (remaining === 0) db.prepare("UPDATE assignments SET status = 'marked', marked_at = ? WHERE id = ? AND status = 'submitted'").run(at, assignment.id);
    return { kind: 'saved', remaining } as const;
  });
}

export interface MarkingView {
  assignmentId: number; studentName: string; title: string; submittedAt: string | null; status: AssignmentStatus;
  questions: { id: string; number: number; prompt: string; files: AnswerFileRow[]; mark: MarkInput | null }[];
}

export async function markingView(deps: AnswerDeps, tutor: Tutor, assignmentId: number): Promise<MarkingView | 'not-found' | 'forbidden' | 'drive' | 'unreadable'> {
  const assignment = markable(deps.db, tutor, assignmentId);
  if (typeof assignment === 'string') return assignment;
  const file = await assignedHomework(deps, assignment);
  if (typeof file === 'string') return file;
  const student = getStudent(deps.db, assignment.studentId);
  const files = answerFiles(deps.db, assignment.id);
  const marks = latestMarks(deps.db, assignment.id);
  return {
    assignmentId: assignment.id, studentName: student ? `${student.firstName} ${student.lastName}` : '', title: file.title,
    submittedAt: assignment.submittedAt, status: assignment.status,
    questions: file.questions.map((q, i) => ({
      id: q.id, number: i + 1, prompt: q.prompt, files: files.filter(f => f.questionId === q.id), mark: marks.get(q.id) ?? null,
    })),
  };
}
