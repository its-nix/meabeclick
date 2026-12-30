/** Which skills a report's practice is made from. Pure over the database rows it is given. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterSkill, MasterTree } from '../../tree/master.ts';
import { inScope } from '../../tree/colors.ts';
import type { StudentTree } from '../tree-store.ts';

export interface ReportMarkRow { nodeKey: string; color: 'yellow' | 'red' | 'green' }

/** The report's own marks: its tree events, in order. */
export function reportMarks(db: DatabaseSync, reportId: number): ReportMarkRow[] {
  return (db.prepare("SELECT node_key, color FROM tree_events WHERE source = 'report' AND ref = ? ORDER BY id").all(`report:${reportId}`) as
    { node_key: string; color: ReportMarkRow['color'] }[]).map(r => ({ nodeKey: r.node_key, color: r.color }));
}

function index(master: MasterTree) {
  const topics = new Map(master.topics.map(t => [t.key, t]));
  const skills = new Map<string, { skill: MasterSkill; topic: string }>();
  for (const t of master.topics) for (const s of t.skills) skills.set(s.key, { skill: s, topic: t.key });
  /** A topic gives its skills in master order; a skill gives itself. */
  const expand = (key: string): string[] => topics.get(key)?.skills.map(s => s.key) ?? (skills.has(key) ? [key] : []);
  /** The skills of the topics this node builds on: a topic's needs, or for a skill, its topic's needs. */
  const buildsOn = (key: string): string[] => {
    const topic = topics.get(key) ?? topics.get(skills.get(key)?.topic ?? '');
    return (topic?.needs ?? []).flatMap(expand);
  };
  return { skills, expand, buildsOn };
}

const unique = (keys: string[]) => [...new Set(keys)];

/** At most 3 basic, in-scope skills that are not green and not in skip: red, yellow, then what red and yellow build on. */
export function gameSkills(master: MasterTree, tree: StudentTree, marks: ReportMarkRow[], skip: ReadonlySet<string>): string[] {
  const { skills, expand, buildsOn } = index(master);
  const of = (color: string) => marks.filter(m => m.color === color).map(m => m.nodeKey);
  const candidates = unique([
    ...of('red').flatMap(expand), ...of('yellow').flatMap(expand), ...of('red').flatMap(buildsOn), ...of('yellow').flatMap(buildsOn),
  ]);
  return candidates.filter(key => {
    const s = skills.get(key)!.skill;
    return s.basic && inScope(s, tree.scope) && tree.computed.skills[key]?.color !== 'green' && !skip.has(key);
  }).slice(0, 3);
}

/** At most 8 in-scope skills of the red, then yellow, then green marks. */
export function homeworkSkills(master: MasterTree, tree: StudentTree, marks: ReportMarkRow[]): string[] {
  const { skills, expand } = index(master);
  const of = (color: string) => marks.filter(m => m.color === color).flatMap(m => expand(m.nodeKey));
  return unique([...of('red'), ...of('yellow'), ...of('green')]).filter(key => inScope(skills.get(key)!.skill, tree.scope)).slice(0, 8);
}

/** The tag skills of the student's open game assignments, so a report does not make a second game for one. Flashcards do not count. */
export function openGameSkills(db: DatabaseSync, studentId: number): Set<string> {
  const rows = db.prepare(`SELECT v.tags FROM assignments a JOIN library_versions v ON v.id = a.version_id
    JOIN library_items i ON i.id = v.item_id WHERE a.student_id = ? AND a.status = 'open' AND i.kind = 'game'`).all(studentId) as { tags: string }[];
  return new Set(rows.map(r => JSON.parse(r.tags) as { skills: string[]; kind?: string }).filter(t => t.kind !== 'cards').flatMap(t => t.skills));
}
