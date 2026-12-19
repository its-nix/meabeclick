/** Which student got which approved library version (migration 10). A version is assigned once per student. */
import type { DatabaseSync } from 'node:sqlite';
import type { LibraryKind } from '../library/store.ts';

export type AssignmentStatus = 'open' | 'submitted' | 'marked' | 'passed';
export interface Assignment {
  id: number; studentId: number; versionId: number; itemId: number; kind: LibraryKind; reportId: number | null;
  status: AssignmentStatus; assignedAt: string; submittedAt: string | null; markedAt: string | null;
}

/** The new assignment's id, or the existing one for this student and version. Throws for an unapproved version. */
export function assign(db: DatabaseSync, a: { studentId: number; versionId: number; reportId: number | null }, now: Date): number {
  const v = db.prepare('SELECT approved_at FROM library_versions WHERE id = ?').get(a.versionId) as { approved_at: string | null } | undefined;
  if (!v || v.approved_at === null) throw new Error('version not approved');
  db.prepare(`INSERT INTO assignments (student_id, version_id, report_id, assigned_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(student_id, version_id) DO NOTHING`).run(a.studentId, a.versionId, a.reportId, now.toISOString());
  const r = db.prepare('SELECT id FROM assignments WHERE student_id = ? AND version_id = ?').get(a.studentId, a.versionId) as { id: number };
  return Number(r.id);
}

type Row = {
  id: number; student_id: number; version_id: number; item_id: number; kind: LibraryKind; report_id: number | null;
  status: AssignmentStatus; assigned_at: string; submitted_at: string | null; marked_at: string | null;
};

export function getAssignment(db: DatabaseSync, id: number): Assignment | null {
  const r = db.prepare(`SELECT a.*, v.item_id, i.kind FROM assignments a JOIN library_versions v ON v.id = a.version_id
    JOIN library_items i ON i.id = v.item_id WHERE a.id = ?`).get(id) as Row | undefined;
  if (!r) return null;
  return {
    id: Number(r.id), studentId: Number(r.student_id), versionId: Number(r.version_id), itemId: Number(r.item_id), kind: r.kind,
    reportId: r.report_id === null ? null : Number(r.report_id), status: r.status, assignedAt: r.assigned_at,
    submittedAt: r.submitted_at, markedAt: r.marked_at,
  };
}
