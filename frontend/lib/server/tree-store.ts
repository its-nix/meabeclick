import type { DatabaseSync } from 'node:sqlite';
import type { Level, MasterTree } from '../tree/master.ts';
import { computeTree, type ComputedTree, type MarkColor, type StudentScope, type TreeEvent } from '../tree/colors.ts';
import { inTransaction } from './db.ts';

export type EventSource = 'report' | 'game' | 'homework' | 'override' | 'import';
export interface NewTreeEvent { nodeKey: string; color: MarkColor; source: EventSource; actorTutorId: number | null; ref: string | null; at: string }
export interface StoredTreeEvent extends TreeEvent { source: EventSource; actorTutorId: number | null; ref: string | null }
export interface StudentTree { studentId: number; masterVersion: number; scope: StudentScope; computed: ComputedTree; events: StoredTreeEvent[] }

const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Gives a student their tree. Refuses a master that nobody has signed off. */
export function createStudentTree(db: DatabaseSync, studentId: number, master: MasterTree, at: string): void {
  if (master.reviewed === null) throw new Error('the master tree is not signed off');
  db.prepare('INSERT INTO student_trees (student_id, master_version, created_at) VALUES (?, ?, ?)').run(studentId, master.version, at);
}

function nodeKeys(master: MasterTree): Set<string> {
  const keys = new Set<string>();
  for (const t of master.topics) {
    keys.add(t.key);
    for (const s of t.skills) keys.add(s.key);
  }
  return keys;
}

/** Appends events after checking every one of them; all are written or none. Returns their ids in order. */
export function recordTreeEvents(db: DatabaseSync, studentId: number, master: MasterTree, events: NewTreeEvent[]): number[] {
  const keys = nodeKeys(master);
  for (const e of events) {
    if (!keys.has(e.nodeKey)) throw new Error(`unknown node ${e.nodeKey}`);
    if (e.source === 'override' && e.actorTutorId === null) throw new Error('an override needs a tutor');
    if (typeof e.at !== 'string' || !ISO_TIME.test(e.at) || Number.isNaN(Date.parse(e.at))) throw new Error(`bad time ${e.at}`);
  }
  return inTransaction(db, () => {
    if (!db.prepare('SELECT 1 FROM student_trees WHERE student_id = ?').get(studentId)) throw new Error(`no tree for student ${studentId}`);
    const insert = db.prepare('INSERT INTO tree_events (student_id, node_key, color, source, actor_tutor_id, ref, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    return events.map(e => Number(insert.run(studentId, e.nodeKey, e.color, e.source, e.actorTutorId, e.ref, e.at).lastInsertRowid));
  });
}

/** The student's tree as it stands: their scope, every event in order, and the colors those give. */
export function readStudentTree(db: DatabaseSync, studentId: number, master: MasterTree): StudentTree {
  const row = db.prepare(
    'SELECT t.master_version, s.grade, s.levels FROM student_trees t JOIN students s ON s.id = t.student_id WHERE t.student_id = ?',
  ).get(studentId) as { master_version: number; grade: number; levels: string } | undefined;
  if (!row) throw new Error(`no tree for student ${studentId}`);
  const scope: StudentScope = { grade: Number(row.grade), levels: JSON.parse(row.levels) as Level[] };
  const events = (db.prepare(
    'SELECT id, node_key, color, source, actor_tutor_id, ref, at FROM tree_events WHERE student_id = ? ORDER BY at, id',
  ).all(studentId) as { id: number; node_key: string; color: MarkColor; source: EventSource; actor_tutor_id: number | null; ref: string | null; at: string }[])
    .map(r => ({ id: Number(r.id), nodeKey: r.node_key, color: r.color, at: r.at, source: r.source, actorTutorId: r.actor_tutor_id === null ? null : Number(r.actor_tutor_id), ref: r.ref }));
  return { studentId, masterVersion: Number(row.master_version), scope, computed: computeTree(master, scope, events), events };
}
