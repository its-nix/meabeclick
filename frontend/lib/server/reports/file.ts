/**
 * Filing a lesson report. Every field is checked first; then one transaction writes the report, one tree event per
 * mark, the PDF bytes (kept in the database until the upload job has stored them in Drive) and the report's jobs.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { inScope, type StudentScope } from '../../tree/colors.ts';
import type { Level } from '../../tree/master.ts';
import type { Tutor } from '../accounts.ts';
import { queueAgentEvent } from '../agent/events.ts';
import { inTransaction } from '../db.ts';
import { getBooking, type Booking } from '../booking/store.ts';
import { sha256Hex } from '../drive/files.ts';
import { enqueueJob } from '../jobs/queue.ts';
import { recordTreeEvents } from '../tree-store.ts';

export const PDF_MAX_BYTES = 40 * 1024 * 1024, NOTE_MAX = 1000, MARKS_MAX = 60;
export interface ReportMark { node: string; color: 'yellow' | 'red' | 'green' }
export type ReportFieldError = 'pdf-missing' | 'pdf-type' | 'pdf-size' | 'note' | 'marks';
export type FileReportResult =
  | { kind: 'filed'; reportId: number }
  | { kind: 'invalid'; errors: ReportFieldError[] }
  | { kind: 'refused'; code: 'not-found' | 'forbidden' | 'cancelled' | 'not-started' | 'already' };

export const REPORT_JOB_KINDS = ['report.notes', 'report.games', 'report.homework', 'report.cards'] as const;
const JOB_SUFFIX: Record<(typeof REPORT_JOB_KINDS)[number], string> = { 'report.notes': 'notes', 'report.games': 'games', 'report.homework': 'homework', 'report.cards': 'cards' };

const COLORS = new Set(['yellow', 'red', 'green']);
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** A JSON string of [{node, color}]; null on any bad shape, color, repeated node, or more than MARKS_MAX marks. */
export function parseMarks(raw: unknown): ReportMark[] | null {
  if (typeof raw !== 'string') return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(v) || v.length > MARKS_MAX) return null;
  const seen = new Set<string>();
  const out: ReportMark[] = [];
  for (const m of v) {
    if (!m || typeof m !== 'object') return null;
    const { node, color } = m as { node?: unknown; color?: unknown };
    if (typeof node !== 'string' || !node || typeof color !== 'string' || !COLORS.has(color) || seen.has(node)) return null;
    seen.add(node);
    out.push({ node, color: color as ReportMark['color'] });
  }
  return out;
}

/** The booking a tutor may report on: its own tutor or the owner. A lesson kept only for its charge has no report. */
export function reportableBooking(db: DatabaseSync, tutor: Tutor, bookingId: number): Booking | 'not-found' | 'forbidden' {
  const b = getBooking(db, bookingId);
  if (!b || db.prepare('SELECT 1 FROM bookings WHERE id = ? AND history_only = 1').get(bookingId)) return 'not-found';
  if (b.tutorId !== tutor.id && tutor.role !== 'owner') return 'forbidden';
  return b;
}

/** Node keys a report may mark for this scope: a topic with a skill in scope, or a skill in scope. */
export function markableNodes(master: MasterTree, scope: StudentScope): Set<string> {
  const keys = new Set<string>();
  for (const t of master.topics) {
    for (const s of t.skills) {
      if (!inScope(s, scope)) continue;
      keys.add(s.key);
      keys.add(t.key);
    }
  }
  return keys;
}

const isPdf = (b: Uint8Array) => PDF_MAGIC.every((x, i) => b[i] === x);

export function fileReport(
  deps: { db: DatabaseSync; master: MasterTree; now: () => Date; env?: Record<string, string | undefined> },
  a: { tutor: Tutor; bookingId: number; pdf: Uint8Array | null; note: string; marks: ReportMark[] | null },
): FileReportResult {
  const { db, master } = deps;
  const now = deps.now();
  const b = reportableBooking(db, a.tutor, a.bookingId);
  if (b === 'not-found' || b === 'forbidden') return { kind: 'refused', code: b };
  if (b.status === 'cancelled') return { kind: 'refused', code: 'cancelled' };
  if (b.start > now.toISOString()) return { kind: 'refused', code: 'not-started' };

  const student = db.prepare('SELECT grade, levels FROM students WHERE id = ?').get(b.studentId) as { grade: number; levels: string };
  const scope: StudentScope = { grade: Number(student.grade), levels: JSON.parse(student.levels) as Level[] };
  const errors: ReportFieldError[] = [];
  const pdf = a.pdf;
  if (!pdf || pdf.byteLength === 0) errors.push('pdf-missing');
  else {
    if (pdf.byteLength > PDF_MAX_BYTES) errors.push('pdf-size');
    if (!isPdf(pdf)) errors.push('pdf-type');
  }
  const note = (a.note ?? '').trim();
  if (note.length > NOTE_MAX) errors.push('note');
  const allowed = markableNodes(master, scope);
  if (!a.marks || a.marks.length > MARKS_MAX || a.marks.some(m => !allowed.has(m.node) || !COLORS.has(m.color))
    || new Set(a.marks.map(m => m.node)).size !== a.marks.length) errors.push('marks');
  if (errors.length) return { kind: 'invalid', errors };

  const bytes = pdf!, marks = a.marks!;
  const at = now.toISOString();
  const result: FileReportResult = inTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM lesson_reports WHERE booking_id = ?').get(b.id)) return { kind: 'refused', code: 'already' } as const;
    const reportId = Number(db.prepare(`INSERT INTO lesson_reports (booking_id, student_id, tutor_id, note, pdf_size, pdf_sha256, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(b.id, b.studentId, a.tutor.id, note, bytes.byteLength, sha256Hex(bytes), at).lastInsertRowid);
    recordTreeEvents(db, b.studentId, master, marks.map(m => ({
      nodeKey: m.node, color: m.color, source: 'report' as const, actorTutorId: a.tutor.id, ref: `report:${reportId}`, at,
    })));
    db.prepare('INSERT INTO report_uploads (report_id, bytes, created_at) VALUES (?, ?, ?)').run(reportId, bytes, at);
    for (const kind of REPORT_JOB_KINDS) {
      enqueueJob(db, { kind, key: `report:${reportId}:${JOB_SUFFIX[kind]}`, studentId: b.studentId, payload: { reportId } }, now);
    }
    return { kind: 'filed', reportId } as const;
  });
  if (result.kind === 'filed') queueAgentEvent(db, 'report', b.id, now, deps.env);
  return result;
}
