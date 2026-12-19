/**
 * The student's tree as the page draws it, for the family and for the tutor: each strand laid out after the
 * level filter, each topic's color from the whole master, and where every skill's color came from.
 * Plain, serializable data; the client component only draws it.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Cause, Color, MarkColor } from '../../tree/colors.ts';
import { focusNode, layoutStrand, type StrandLayout } from '../../tree/layout.ts';
import type { MasterTopic, MasterTree, StrandKey } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import { gradesText, levelTree, placesCount, studentStrands, topicGrades } from '../../tree/student-view.ts';
import { familyDay, tutorDate } from '../../when.ts';
import { getStudent } from '../accounts.ts';
import { readStudentTree, type EventSource, type StoredTreeEvent } from '../tree-store.ts';

export interface TreeSkillView { key: string; title: string; color: Color; origin: string }
export interface TreeTopicView {
  key: string; title: string; emoji: string; color: Color; grades: string; hint: boolean; places: number; skills: TreeSkillView[];
}
export interface TreeStrandView { key: StrandKey; title: string; layout: StrandLayout; focus: string | null }
export interface TreeViewData {
  studentId: number; firstName: string; scope: string; strands: TreeStrandView[];
  topics: Record<string, TreeTopicView>; initialStrand: StrandKey | null;
}
export interface HistoryRow { eventId: number; date: string; node: string; color: MarkColor; source: string }

const hasTree = (db: DatabaseSync, studentId: number) => !!db.prepare('SELECT 1 FROM student_trees WHERE student_id = ?').get(studentId);

const tutorNames = (db: DatabaseSync) =>
  new Map((db.prepare('SELECT id, name FROM tutors').all() as { id: number; name: string }[]).map(r => [Number(r.id), r.name]));

/** The ids after a ref's prefix, e.g. 'report:12' → 12, for every event with that prefix. */
function refIds(events: StoredTreeEvent[], prefix: string): number[] {
  const ids = new Set<number>();
  for (const e of events) {
    const m = e.ref?.startsWith(prefix) ? /^(\d{1,12})$/.exec(e.ref.slice(prefix.length)) : null;
    if (m) ids.add(Number(m[1]));
  }
  return [...ids];
}
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Each referenced report's lesson start, and each referenced game result's score: one query each. */
function evidence(db: DatabaseSync, events: StoredTreeEvent[]) {
  const reportIds = refIds(events, 'report:');
  const gameIds = refIds(events, 'game-result:');
  const lessons = new Map(reportIds.length === 0 ? [] : (db.prepare(
    `SELECT r.id, b.start FROM lesson_reports r JOIN bookings b ON b.id = r.booking_id WHERE r.id IN (${marks(reportIds.length)})`,
  ).all(...reportIds) as { id: number; start: string }[]).map(r => [Number(r.id), r.start]));
  const games = new Map(gameIds.length === 0 ? [] : (db.prepare(
    `SELECT id, correct, total FROM game_results WHERE id IN (${marks(gameIds.length)})`,
  ).all(...gameIds) as { id: number; correct: number; total: number }[]).map(r => [Number(r.id), { correct: Number(r.correct), total: Number(r.total) }]));
  return { lessons, games };
}

const refId = (ref: string | null, prefix: string) => (ref?.startsWith(prefix) ? Number(ref.slice(prefix.length)) : NaN);

export function studentTreeView(db: DatabaseSync, master: MasterTree, studentId: number): TreeViewData | null {
  const student = getStudent(db, studentId);
  if (!student || !hasTree(db, studentId)) return null;
  const tree = readStudentTree(db, studentId, master);
  const { scope, computed, events } = tree;
  const byId = new Map(events.map(e => [e.id, e]));
  const topicsByKey = new Map(master.topics.map(t => [t.key, t]));
  const names = tutorNames(db);
  const { lessons, games } = evidence(db, events);

  const origin = (color: Color, cause: Cause): string => {
    if (cause.kind === 'grade') return color === 'gray' ? 'עוד לא בתכנית' : 'לפי הכיתה';
    if (cause.kind === 'spread') return `ירוק כי הנושא ${topicsByKey.get(cause.fromTopic)?.title ?? ''} הובן`;
    const e = byId.get(cause.eventId);
    if (!e) return '';
    switch (e.source) {
      case 'report': {
        const start = lessons.get(refId(e.ref, 'report:'));
        return start ? `מהשיעור ב${familyDay(start)}` : 'מדיווח השיעור';
      }
      case 'game': {
        const g = games.get(refId(e.ref, 'game-result:'));
        return g ? `ממשחק תרגול, ${g.correct} מתוך ${g.total}` : 'ממשחק תרגול';
      }
      case 'homework': return `מבדיקת שיעורי הבית ב${familyDay(e.at)}`;
      case 'override': return `סימון של ${e.actorTutorId === null ? '' : names.get(e.actorTutorId) ?? ''} ב${familyDay(e.at)}`;
      case 'import': return 'מהמעקב שלנו לפני האתר החדש';
    }
  };

  const level = levelTree(master, scope);
  const strands = studentStrands(master, scope);
  const places = placesCount(strands);
  const hints = new Set(computed.hints);
  const levelTopics = new Map(level.topics.map(t => [t.key, t]));
  const topics: Record<string, TreeTopicView> = {};
  for (const t of level.topics) {
    const range = topicGrades(t, scope);
    topics[t.key] = {
      key: t.key, title: t.title, emoji: t.emoji, color: computed.topics[t.key], grades: range ? gradesText(range) : '',
      hint: hints.has(t.key), places: places[t.key] ?? 0,
      skills: t.skills.map(s => {
        const st = computed.skills[s.key];
        return { key: s.key, title: s.title, color: st.color, origin: origin(st.color, st.cause) };
      }),
    };
  }

  const atGrade = (key: string) => {
    const t: MasterTopic | undefined = levelTopics.get(key);
    const range = t ? topicGrades(t, scope) : null;
    return !!range && range.from <= scope.grade && scope.grade <= range.to;
  };
  const strandViews: TreeStrandView[] = strands.map(s => {
    const layout = layoutStrand(s.roots);
    return { key: s.key, title: s.title, layout, focus: focusNode(layout, atGrade) };
  });
  const initialStrand = strandViews.find(s => s.focus !== null)?.key ?? strandViews[0]?.key ?? null;
  return { studentId, firstName: student.firstName, scope: scopeLabel(scope), strands: strandViews, topics, initialStrand };
}

const SOURCE: Record<Exclude<EventSource, 'override'>, string> = {
  report: 'דיווח שיעור', game: 'משחק תרגול', homework: 'שיעורי בית', import: 'ייבוא',
};

/** The student's color events, newest first. */
export function treeHistory(db: DatabaseSync, master: MasterTree, studentId: number, limit = 100): HistoryRow[] {
  const nodeName = new Map<string, string>();
  for (const t of master.topics) {
    nodeName.set(t.key, `${t.emoji} ${t.title}`);
    for (const s of t.skills) nodeName.set(s.key, s.title);
  }
  const names = tutorNames(db);
  const rows = db.prepare(
    'SELECT id, node_key, color, source, actor_tutor_id, at FROM tree_events WHERE student_id = ? ORDER BY at DESC, id DESC LIMIT ?',
  ).all(studentId, Math.max(0, Math.floor(limit))) as { id: number; node_key: string; color: MarkColor; source: EventSource; actor_tutor_id: number | null; at: string }[];
  return rows.map(r => ({
    eventId: Number(r.id), date: tutorDate(r.at), node: nodeName.get(r.node_key) ?? r.node_key, color: r.color,
    source: r.source === 'override' ? `סימון ידני: ${r.actor_tutor_id === null ? '' : names.get(Number(r.actor_tutor_id)) ?? ''}` : SOURCE[r.source],
  }));
}
