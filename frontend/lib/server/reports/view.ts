/** What the report page shows: the lesson, the student's in-scope topics with their colors, and the filed report. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { inScope, type Color } from '../../tree/colors.ts';
import { bookingTopics } from '../../tree/topics.ts';
import type { Tutor } from '../accounts.ts';
import { lessonTopic } from '../prep/prompt.ts';
import { readStudentTree } from '../tree-store.ts';
import { reportableBooking } from './file.ts';

export interface ReportTopic { key: string; title: string; emoji: string; color: Color; skills: { key: string; title: string; color: Color }[] }
export interface ReportFormView {
  bookingId: number; studentId: number; studentName: string; firstName: string; start: string; minutes: number; topic: string;
  /** The booking's topic key. */
  preselect: string | null;
  /** bookingTopics order; in-scope skills only. */
  strands: { title: string; topics: ReportTopic[] }[];
  filed: null | { reportId: number; note: string; notes: 'waiting' | 'stored' | 'failed' };
}

export function reportExists(db: DatabaseSync, bookingId: number): boolean {
  return !!db.prepare('SELECT 1 FROM lesson_reports WHERE booking_id = ?').get(bookingId);
}

export function reportFormView(db: DatabaseSync, master: MasterTree, tutor: Tutor, bookingId: number): ReportFormView | 'not-found' | 'forbidden' {
  const b = reportableBooking(db, tutor, bookingId);
  if (b === 'not-found' || b === 'forbidden') return b;
  const s = db.prepare('SELECT first_name, last_name FROM students WHERE id = ?').get(b.studentId) as { first_name: string; last_name: string };
  const tree = readStudentTree(db, b.studentId, master);
  const byKey = new Map(master.topics.map(t => [t.key, t]));
  const strands = bookingTopics(master, tree.scope).map(g => ({
    title: g.title,
    topics: g.topics.map(({ key }) => {
      const t = byKey.get(key)!;
      return {
        key, title: t.title, emoji: t.emoji, color: tree.computed.topics[key],
        skills: t.skills.filter(k => inScope(k, tree.scope)).map(k => ({ key: k.key, title: k.title, color: tree.computed.skills[k.key].color })),
      };
    }),
  }));
  const r = db.prepare('SELECT id, note, notes_file_id FROM lesson_reports WHERE booking_id = ?').get(b.id) as
    { id: number; note: string; notes_file_id: number | null } | undefined;
  let filed: ReportFormView['filed'] = null;
  if (r) {
    const job = db.prepare('SELECT state FROM jobs WHERE key = ?').get(`report:${r.id}:notes`) as { state: string } | undefined;
    filed = { reportId: Number(r.id), note: r.note, notes: r.notes_file_id !== null ? 'stored' : job?.state === 'failed' ? 'failed' : 'waiting' };
  }
  return {
    bookingId: b.id, studentId: b.studentId, studentName: `${s.first_name} ${s.last_name}`, firstName: s.first_name,
    start: b.start, minutes: b.minutes, topic: lessonTopic(master, b), preselect: b.topicKey, strands, filed,
  };
}
