/**
 * The prompt a tutor pastes into the student's ChatGPT Project before a lesson: the booking, the tree's red and
 * yellow topics, the "worth checking" hints and the last report's note, filled into PROMPT_TEMPLATE in one pass.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import type { Color } from '../../tree/colors.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import { getStudent } from '../accounts.ts';
import { getBooking, type Booking } from '../booking/store.ts';
import { readStudentTree, type StudentTree } from '../tree-store.ts';
import { PROMPT_PLACEHOLDERS, PROMPT_TEMPLATE } from './prompt-template.ts';

export type PromptValues = Record<(typeof PROMPT_PLACEHOLDERS)[number], string>;

const LIST_MAX = 15;
const known = new Set<string>(PROMPT_PLACEHOLDERS);

/** Replaces every {{name}} in one pass, so a value that holds "{{…}}" stays as written. */
export function fillTemplate(template: string, values: PromptValues): string {
  return template.replace(/\{\{([^{}]*)\}\}/g, (_, name: string) => {
    if (!known.has(name) || !Object.hasOwn(values, name)) throw new Error(`unknown placeholder ${name}`);
    return values[name as keyof PromptValues];
  });
}

/** The topic's title, the family's own words, or ''. */
export function lessonTopic(master: MasterTree, b: Pick<Booking, 'topicKey' | 'topicOther'>): string {
  const title = b.topicKey ? master.topics.find(t => t.key === b.topicKey)?.title : undefined;
  return title ?? b.topicOther?.trim() ?? '';
}

function list(lines: string[]): string {
  if (lines.length === 0) return '- אין';
  const shown = lines.slice(0, LIST_MAX);
  if (lines.length > LIST_MAX) shown.push(`- ועוד ${lines.length - LIST_MAX}`);
  return shown.join('\n');
}

function colored(master: MasterTree, tree: StudentTree, color: Color): string {
  return list(master.topics
    .filter(t => tree.computed.topics[t.key] === color)
    .map(t => `- ${t.emoji} ${t.title}: ${t.skills.filter(s => tree.computed.skills[s.key]?.color === color).map(s => s.title).join(', ')}`));
}

function lastNote(db: DatabaseSync, b: Booking): string {
  const r = db.prepare(`SELECT r.note FROM lesson_reports r JOIN bookings k ON k.id = r.booking_id
    WHERE r.student_id = ? AND k.start < ? ORDER BY k.start DESC, r.id DESC LIMIT 1`).get(b.studentId, b.start) as { note: string } | undefined;
  if (!r) return 'זה השיעור הראשון באתר';
  return r.note.trim() || 'אין הערה';
}

export function prepPrompt(db: DatabaseSync, master: MasterTree, bookingId: number): string {
  const b = getBooking(db, bookingId);
  if (!b) throw new Error(`no booking ${bookingId}`);
  const s = getStudent(db, b.studentId);
  if (!s) throw new Error(`no student ${b.studentId}`);
  const tree = readStudentTree(db, b.studentId, master);
  const hinted = new Set(tree.computed.hints);
  return fillTemplate(PROMPT_TEMPLATE, {
    studentName: `${s.firstName} ${s.lastName}`,
    scope: scopeLabel(tree.scope),
    minutes: String(b.minutes),
    topic: lessonTopic(master, b) || 'לא צוין',
    familyNote: b.note.trim() || 'לא כתבו',
    red: colored(master, tree, 'red'),
    yellow: colored(master, tree, 'yellow'),
    hints: list(master.topics.filter(t => hinted.has(t.key)).map(t => `- ${t.emoji} ${t.title}`)),
    lastNote: lastNote(db, b),
  });
}
