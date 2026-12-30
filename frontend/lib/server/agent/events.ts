/**
 * The lesson agent's events (migration 14): a booked lesson to prepare, a filed report to learn from.
 *
 * The site only keeps the list. A small program on the server (server/lesson-agent/worker) asks for the next one,
 * runs the agent and reports the end. Each event carries the full current picture, so a lost one is repaired by
 * the next. It never carries a phone, an email or a payment. Off unless LESSON_AGENT_KEY is set.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Color } from '../../tree/colors.ts';
import type { MasterTree } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import type { HomeworkFile } from '../../practice/formats.ts';
import { israelDay, israelTime } from '../../shared/dates.ts';
import { getStudent } from '../accounts.ts';
import { getBooking, type Booking } from '../booking/store.ts';
import { inTransaction } from '../db.ts';
import { latestMarks } from '../practice/marking.ts';
import { familyFiles } from '../prep/lessons.ts';
import { lessonTopic } from '../prep/topic.ts';
import { readStudentTree } from '../tree-store.ts';

export type AgentEventKind = 'booked' | 'report';
/** A run that has not ended by now is late: its place is free and the tutor is told. */
export const LATE_MS = 3_600_000;
/** The worker gives a run up after six hours and says so; with no word by now the event was lost. */
const LOST_MS = 7 * 3_600_000;
const MAX_RUNNING = 2;

interface LessonFacts { id: number; date: string; start: string; minutes: number; topic: string; familyNote: string }
export interface AgentEvent {
  event: AgentEventKind; eventId: string;
  student: { id: number; name: string; level: string };
  map: { red: string[]; yellow: string[]; check: string[] };
  lesson: LessonFacts;
  reports: { lessonId: number; date: string; note: string; marks: { topic: string; color: string }[] }[];
  homework: { title: string; status: string; marks: { question: string; mark: string; comment: string }[] }[];
  upcoming: LessonFacts[];
  files: { id: number; kind: 'family-file' | 'lesson-notes'; name: string }[];
}

type Row = { id: number; key: string; kind: AgentEventKind; student_id: number; booking_id: number; state: string; sent_at: string | null };

/** Queues an event once. A booking or a report never fails because of it. */
export function queueAgentEvent(db: DatabaseSync, kind: AgentEventKind, bookingId: number, now: Date, env: Record<string, string | undefined> = process.env): void {
  if (!env.LESSON_AGENT_KEY?.trim()) return;
  try {
    db.prepare(`INSERT INTO agent_events (key, kind, student_id, booking_id, created_at)
      SELECT ?, ?, student_id, id, ? FROM bookings WHERE id = ? ON CONFLICT(key) DO NOTHING`).run(`${kind}:b${bookingId}`, kind, now.toISOString(), bookingId);
  } catch (e) {
    console.error(`agent: ${kind} b${bookingId} was not queued: ${(e as { code?: string }).code ?? 'error'}`);
  }
}

const facts = (master: MasterTree, b: Booking): LessonFacts => ({
  id: b.id, date: israelDay(b.start), start: israelTime(b.start), minutes: b.minutes, topic: lessonTopic(master, b), familyNote: b.note.trim(),
});

function buildEvent(db: DatabaseSync, master: MasterTree, row: Row, now: Date): AgentEvent {
  const b = getBooking(db, Number(row.booking_id))!, s = getStudent(db, b.studentId)!;
  const tree = readStudentTree(db, s.id, master);
  const hints = new Set(tree.computed.hints);
  const colored = (color: Color) => master.topics.filter(t => tree.computed.topics[t.key] === color)
    .map(t => `${t.title}: ${t.skills.filter(k => tree.computed.skills[k.key]?.color === color).map(k => k.title).join(', ')}`);
  const titles = new Map(master.topics.flatMap(t => [[t.key, t.title] as const, ...t.skills.map(k => [k.key, k.title] as const)]));

  const reports = (db.prepare(`SELECT r.id, r.booking_id, r.note, r.notes_file_id, k.start FROM lesson_reports r JOIN bookings k ON k.id = r.booking_id
    WHERE r.student_id = ? ORDER BY k.start, r.id`).all(s.id) as { id: number; booking_id: number; note: string; notes_file_id: number | null; start: string }[]);
  const homework = db.prepare(`SELECT a.id, a.status, v.title, g.content FROM assignments a JOIN library_versions v ON v.id = a.version_id
    JOIN library_items li ON li.id = v.item_id LEFT JOIN game_copies g ON g.sha256 = v.sha256 WHERE a.student_id = ? AND li.kind = 'homework' ORDER BY a.assigned_at, a.id`)
    .all(s.id) as { id: number; status: string; title: string; content: string | null }[];
  const next = db.prepare(`SELECT id FROM bookings WHERE student_id = ? AND id != ? AND status = 'booked' AND history_only = 0 AND "end" > ? ORDER BY start, id`)
    .all(s.id, b.id, now.toISOString()) as { id: number }[];

  const files: AgentEvent['files'] = [];
  if (row.kind === 'booked') files.push(...familyFiles(db, b).map(f => ({ id: f.id, kind: 'family-file' as const, name: f.name })));
  else {
    const page = reports.find(r => Number(r.booking_id) === b.id)?.notes_file_id;
    if (page) files.push({ id: Number(page), kind: 'lesson-notes', name: 'lesson-notes.pdf' });
  }
  return {
    event: row.kind, eventId: row.key,
    student: { id: s.id, name: `${s.firstName} ${s.lastName}`, level: scopeLabel(tree.scope) },
    map: { red: colored('red'), yellow: colored('yellow'), check: master.topics.filter(t => hints.has(t.key)).map(t => t.title) },
    lesson: facts(master, b),
    reports: reports.map(r => ({
      lessonId: Number(r.booking_id), date: israelDay(r.start), note: r.note,
      marks: tree.events.filter(e => e.source === 'report' && e.ref === `report:${r.id}`).map(e => ({ topic: titles.get(e.nodeKey) ?? e.nodeKey, color: e.color })),
    })),
    homework: homework.map(h => {
      // Homework saved before copies were kept has none: its question is then only its id.
      const asked = new Map((h.content ? (JSON.parse(h.content) as HomeworkFile).questions : []).map(q => [q.id, q.prompt]));
      return {
        title: h.title, status: h.status,
        marks: [...latestMarks(db, Number(h.id)).values()].map(m => ({ question: asked.get(m.questionId) ?? m.questionId, mark: m.mark, comment: m.comment ?? '' })),
      };
    }),
    upcoming: next.map(n => facts(master, getBooking(db, Number(n.id))!)),
    files,
  };
}

/**
 * The oldest event that may run now, marked sent; null when there is none. At most two run at once and one per
 * student, since a student's runs share a thread. A report waits for its PDF to reach Drive, up to an hour. A
 * lesson that was cancelled or is over is dropped.
 */
export function nextAgentEvent(db: DatabaseSync, master: MasterTree, now: Date): AgentEvent | null {
  const at = now.toISOString(), late = new Date(now.getTime() - LATE_MS).toISOString();
  return inTransaction(db, () => {
    db.prepare(`UPDATE agent_events SET state = 'dropped', ended_at = ? WHERE state = 'waiting' AND kind = 'booked'
      AND booking_id IN (SELECT id FROM bookings WHERE status = 'cancelled' OR "end" <= ?)`).run(at, at);
    const running = db.prepare("SELECT student_id FROM agent_events WHERE state = 'sent' AND sent_at > ?").all(late) as { student_id: number }[];
    if (running.length >= MAX_RUNNING) return null;
    const row = (db.prepare(`SELECT * FROM agent_events e WHERE state = 'waiting' AND NOT (kind = 'report' AND created_at > ?
      AND EXISTS (SELECT 1 FROM report_uploads u JOIN lesson_reports r ON r.id = u.report_id WHERE r.booking_id = e.booking_id)) ORDER BY id`)
      .all(late) as Row[]).find(r => !running.some(x => x.student_id === r.student_id));
    if (!row) return null;
    const event = buildEvent(db, master, row, now);
    db.prepare("UPDATE agent_events SET state = 'sent', sent_at = ? WHERE id = ?").run(at, row.id);
    return event;
  });
}

/** Ends a sent event, once. Also a late one: the lesson is ready after all. */
export function endAgentEvent(db: DatabaseSync, key: string, status: 'done' | 'failed', reason: string | null, now: Date): boolean {
  const r = db.prepare("UPDATE agent_events SET state = ?, ended_at = ?, reason = ? WHERE key = ? AND state = 'sent'")
    .run(status, now.toISOString(), reason?.slice(0, 200) ?? null, key);
  return Number(r.changes) === 1;
}

/** Whether a running event listed this file. */
export function eventHasFile(db: DatabaseSync, master: MasterTree, key: string, fileId: number, now: Date): boolean {
  const row = db.prepare("SELECT * FROM agent_events WHERE key = ? AND state = 'sent'").get(key) as Row | undefined;
  return !!row && buildEvent(db, master, row, now).files.some(f => f.id === fileId);
}

/** How the preparation of a booked lesson stands. 'failed' is also a lost event, or a booking that never had one. */
export type LessonState = 'ready' | 'preparing' | 'late' | 'failed';
export function lessonState(db: DatabaseSync, bookingId: number, now: Date): LessonState {
  const e = db.prepare("SELECT state, created_at, sent_at FROM agent_events WHERE kind = 'booked' AND booking_id = ?").get(bookingId) as
    { state: string; created_at: string; sent_at: string | null } | undefined;
  if (e?.state === 'done') return 'ready';
  const before = (iso: string, ms: number) => iso <= new Date(now.getTime() - ms).toISOString();
  if (!e || !['waiting', 'sent'].includes(e.state) || (e.state === 'sent' && before(e.sent_at!, LOST_MS))) return 'failed';
  return before(e.created_at, LATE_MS) ? 'late' : 'preparing';
}

/** Queues the tutor's own upcoming lesson again after its preparation failed. False when there is nothing to do. */
export function prepareAgain(db: DatabaseSync, tutorId: number, bookingId: number, now: Date): boolean {
  const at = now.toISOString();
  const mine = db.prepare("SELECT 1 FROM bookings WHERE id = ? AND tutor_id = ? AND status = 'booked' AND history_only = 0 AND start > ?").get(bookingId, tutorId, at);
  if (!mine || lessonState(db, bookingId, now) !== 'failed') return false;
  queueAgentEvent(db, 'booked', bookingId, now);
  db.prepare(`UPDATE agent_events SET state = 'waiting', created_at = ?, sent_at = NULL, ended_at = NULL, reason = NULL
    WHERE kind = 'booked' AND booking_id = ?`).run(at, bookingId);
  return true;
}

/** Lessons still ahead whose run failed, or has not ended an hour after the booking. */
export function lessonsNotReady(db: DatabaseSync, now: Date): { bookingId: number; studentId: number; studentName: string; at: string }[] {
  return (db.prepare(`SELECT e.booking_id, e.student_id, e.created_at, s.first_name, s.last_name FROM agent_events e
    JOIN bookings b ON b.id = e.booking_id JOIN students s ON s.id = e.student_id
    WHERE e.kind = 'booked' AND b.status = 'booked' AND b.start > ?
      AND (e.state = 'failed' OR (e.state IN ('waiting','sent') AND e.created_at <= ?))`)
    .all(now.toISOString(), new Date(now.getTime() - LATE_MS).toISOString()) as
    { booking_id: number; student_id: number; created_at: string; first_name: string; last_name: string }[])
    .map(r => ({ bookingId: Number(r.booking_id), studentId: Number(r.student_id), studentName: `${r.first_name} ${r.last_name}`, at: r.created_at }));
}
