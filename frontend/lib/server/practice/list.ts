/** A student's own practice: the games and homework assigned to them, newest first. */
import type { DatabaseSync } from 'node:sqlite';
import type { LibraryKind } from '../library/store.ts';
import type { AssignmentStatus } from './assignments.ts';
import { bestResult } from './play.ts';

export interface PracticeEntry {
  assignmentId: number; kind: LibraryKind; title: string; status: AssignmentStatus; assignedAt: string;
  best: { correct: number; total: number; passed: boolean } | null;
}

/** Approved, assigned items only; an item the tutor dismissed is left out. */
export function practiceFor(db: DatabaseSync, studentId: number): PracticeEntry[] {
  const rows = db.prepare(`SELECT a.id, a.status, a.assigned_at, li.kind, v.title FROM assignments a
    JOIN library_versions v ON v.id = a.version_id JOIN library_items li ON li.id = v.item_id
    WHERE a.student_id = ? AND v.approved_at IS NOT NULL AND li.status = 'active'
    ORDER BY a.assigned_at DESC, a.id DESC`).all(studentId) as
    { id: number; status: AssignmentStatus; assigned_at: string; kind: LibraryKind; title: string }[];
  return rows.map(r => ({
    assignmentId: Number(r.id), kind: r.kind, title: r.title, status: r.status, assignedAt: r.assigned_at,
    best: r.kind === 'game' ? bestResult(db, Number(r.id)) : null,
  }));
}
