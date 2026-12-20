/**
 * The master tree of school mathematics: the one file every student's tree
 * is built from (spec: docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md,
 * "Master tree"). Pure data types and helpers, shared by the server and the
 * tree view; the file itself lives at templates/tree/master-tree.json.
 */

export type StrandKey = 'numbers' | 'algebra' | 'functions' | 'geometry' | 'data';
export type Level = 3 | 4 | 5;

/** Where a skill is taught. `level` (3/4/5 יח"ל) is present iff grade >= 10. */
export interface Placement { grade: number; level?: Level }

/**
 * One questionnaire's restriction on a skill. The questionnaire's third digit
 * is its level (353xx = 3, 354xx = 4, 355xx = 5 יח"ל).
 */
export interface ExamEntry { questionnaire: string; scope: 'excluded' | 'restricted'; note: string }

/** The level a questionnaire such as "35471" belongs to. */
export const questionnaireLevel = (q: string): Level => Number(q[2]) as Level;

export interface MasterSkill {
  key: string;
  title: string;
  gloss?: string;
  /** Bagrut questionnaires that leave the skill out or narrow it, from the templates' examRestrictions. */
  exam?: ExamEntry[];
  /** Shallow enough for a short auto-generated game. */
  basic: boolean;
  placements: Placement[];
}

export interface MasterTopic {
  key: string;
  title: string;
  strand: StrandKey;
  emoji: string;
  /** Topics this one builds on. Across all topics these form a DAG. */
  needs: string[];
  skills: MasterSkill[];
  /** Open questions for the reviewer; none may remain in a complete tree. */
  notes?: string[];
}

export interface MasterTree {
  format: 'meabeclick.master-tree';
  formatVersion: 1;
  version: number;
  /** null until Lior or Nikol has read the tree end to end. */
  reviewed: { by: string; date: string } | null;
  strands: { key: StrandKey; title: string }[];
  topics: MasterTopic[];
}

export const STRANDS: readonly { key: StrandKey; title: string }[] = Object.freeze([
  { key: 'numbers', title: 'מספרים ופעולות' },
  { key: 'algebra', title: 'אלגברה' },
  { key: 'functions', title: 'פונקציות וחשבון' },
  { key: 'geometry', title: 'גאומטריה וטריגונומטריה' },
  { key: 'data', title: 'הסתברות וסטטיסטיקה' },
]);

/** Stands in for an emoji nobody has chosen yet. */
export const PLACEHOLDER_EMOJI = '❔';

/** The earliest grade any of the topic's skills is taught in. */
export function topicMinGrade(topic: MasterTopic): number {
  let min = Infinity;
  for (const skill of topic.skills) for (const p of skill.placements) min = Math.min(min, p.grade);
  return min;
}
