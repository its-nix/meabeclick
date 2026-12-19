/**
 * A student's strands, as drawn: topics outside the student's exam level are dropped first,
 * then each strand is unfolded, so no main copy hangs under a topic that level never studies.
 * Pure. Colors are still computed on the whole master (computeTree), never on this filtered tree.
 */
import type { StudentScope } from './colors.ts';
import { STRANDS, type MasterSkill, type MasterTopic, type MasterTree, type Placement, type StrandKey } from './master.ts';
import { gradeLabel } from './scope-label.ts';
import { unfoldStrand, type DisplayNode } from './unfold.ts';

/** A placement the student's level studies: any grade 1–9 one, every one below grade 10, or one at their level. */
const placementInLevel = (p: Placement, scope: StudentScope) =>
  scope.grade < 10 || p.grade <= 9 || (p.level !== undefined && scope.levels.includes(p.level));

export function skillInLevel(skill: MasterSkill, scope: StudentScope): boolean {
  return skill.placements.some(p => placementInLevel(p, scope));
}

/** The topics with a kept skill, each with only its kept skills and kept needs, in master order. */
export function levelTree(master: MasterTree, scope: StudentScope): MasterTree {
  const topics: MasterTopic[] = [];
  for (const t of master.topics) {
    const skills = t.skills.filter(s => skillInLevel(s, scope));
    if (skills.length) topics.push({ ...t, skills });
  }
  const kept = new Set(topics.map(t => t.key));
  return { ...master, topics: topics.map(t => ({ ...t, needs: t.needs.filter(n => kept.has(n)) })) };
}

export interface StudentStrand { key: StrandKey; title: string; roots: DisplayNode[] }

/** In STRANDS order; a strand with no kept topic is left out. */
export function studentStrands(master: MasterTree, scope: StudentScope): StudentStrand[] {
  const tree = levelTree(master, scope);
  return STRANDS
    .filter(s => tree.topics.some(t => t.strand === s.key))
    .map(s => ({ key: s.key, title: s.title, roots: unfoldStrand(tree, s.key) }));
}

/** The grades the topic's kept placements span, or null when none is kept. */
export function topicGrades(topic: MasterTopic, scope: StudentScope): { from: number; to: number } | null {
  let from = Infinity, to = -Infinity;
  for (const s of topic.skills) {
    for (const p of s.placements) {
      if (!placementInLevel(p, scope)) continue;
      from = Math.min(from, p.grade);
      to = Math.max(to, p.grade);
    }
  }
  return from === Infinity ? null : { from, to };
}

/** 'כיתה ח׳', or 'כיתה ט׳–י׳' for a range. */
export function gradesText(range: { from: number; to: number }): string {
  return range.from === range.to ? `כיתה ${gradeLabel(range.from)}` : `כיתה ${gradeLabel(range.from)}–${gradeLabel(range.to)}`;
}

/** How many times each topic is drawn, main copy and folded copies together. */
export function placesCount(strands: StudentStrand[]): Record<string, number> {
  const counts: Record<string, number> = {};
  const walk = (nodes: DisplayNode[]) => {
    for (const n of nodes) {
      counts[n.topicKey] = (counts[n.topicKey] ?? 0) + 1;
      walk(n.children);
    }
  };
  for (const s of strands) walk(s.roots);
  return counts;
}
