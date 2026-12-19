// A student's tree colors, computed from the master tree, the student's grade and levels, and their events.
// Pure: no database, no clock. The server stores events; this turns them into colors and hints.
import type { Level, MasterSkill, MasterTopic, MasterTree } from './master.ts';

export type Color = 'gray' | 'white' | 'yellow' | 'red' | 'green';
export type MarkColor = 'white' | 'yellow' | 'red' | 'green';
/** levels is [] for grades 1–9. */
export interface StudentScope { grade: number; levels: Level[] }
/**
 * at is Date#toISOString(). scope is the student's grade and levels when the event was recorded;
 * without it, the current scope is used. A mark reaches only what was in scope when it was made,
 * so a later grade change never stretches an old mark over skills nobody assessed.
 */
export interface TreeEvent { id: number; nodeKey: string; color: MarkColor; at: string; scope?: StudentScope }
export type Cause =
  | { kind: 'grade' }
  | { kind: 'event'; eventId: number }
  | { kind: 'spread'; eventId: number; fromTopic: string };
export interface SkillState { color: Color; cause: Cause }
export interface ComputedTree {
  skills: Record<string, SkillState>;
  topics: Record<string, Color>;
  /** Topic keys worth checking, sorted. */
  hints: string[];
  /** Ids of events whose nodeKey is not in the master. */
  unknownEvents: number[];
}

/** Whether the student is expected to have met this skill by their grade and level. */
export function inScope(skill: MasterSkill, scope: StudentScope): boolean {
  return skill.placements.some(p =>
    p.grade <= 9
      ? p.grade <= scope.grade
      : scope.grade >= 10 && p.level !== undefined && scope.levels.includes(p.level) && p.grade <= scope.grade);
}

/** Red if any skill is red, else yellow if any is yellow, else green if every non-gray skill is green, else white; gray if all are gray. */
export function topicColor(skillColors: Color[]): Color {
  if (skillColors.every(c => c === 'gray')) return 'gray';
  if (skillColors.includes('red')) return 'red';
  if (skillColors.includes('yellow')) return 'yellow';
  if (skillColors.every(c => c === 'gray' || c === 'green')) return 'green';
  return 'white';
}

const byTime = (a: TreeEvent, b: TreeEvent) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id - b.id);

export function computeTree(master: MasterTree, scope: StudentScope, events: TreeEvent[]): ComputedTree {
  const topics = new Map<string, MasterTopic>(master.topics.map(t => [t.key, t]));
  const topicOf = new Map<string, MasterTopic>();
  const skills: Record<string, SkillState> = {};
  const inScopeKeys = new Set<string>();
  for (const t of master.topics) {
    for (const s of t.skills) {
      topicOf.set(s.key, t);
      const ok = inScope(s, scope);
      if (ok) inScopeKeys.add(s.key);
      skills[s.key] = { color: ok ? 'white' : 'gray', cause: { kind: 'grade' } };
    }
  }
  const grayForStudent = (t: MasterTopic) => !t.skills.some(s => inScopeKeys.has(s.key));
  const colorOf = (t: MasterTopic) => topicColor(t.skills.map(s => skills[s.key].color));

  /** Green spread from a topic, through topics that were in scope when the event was made, onto skills that were. */
  const spread = (from: MasterTopic, eventId: number, eventScope: StudentScope) => {
    const seen = new Set<string>([from.key]);
    const queue = [...from.needs];
    while (queue.length) {
      const key = queue.shift()!;
      if (seen.has(key)) continue;
      seen.add(key);
      const t = topics.get(key);
      if (!t) continue;
      const reached = t.skills.filter(s => inScope(s, eventScope));
      if (!reached.length) continue;
      for (const s of reached) {
        const c = skills[s.key].color;
        if (c === 'white' || c === 'yellow') skills[s.key] = { color: 'green', cause: { kind: 'spread', eventId, fromTopic: from.key } };
      }
      queue.push(...t.needs);
    }
  };

  const unknownEvents: number[] = [];
  for (const e of [...events].sort(byTime)) {
    const topic = topics.get(e.nodeKey);
    const owner = topic ?? topicOf.get(e.nodeKey);
    if (!owner) { unknownEvents.push(e.id); continue; }
    const eventScope = e.scope ?? scope;
    const before = colorOf(owner);
    const targets = topic ? topic.skills.filter(s => inScope(s, eventScope)).map(s => s.key) : [e.nodeKey];
    for (const k of targets) skills[k] = { color: e.color, cause: { kind: 'event', eventId: e.id } };
    if (before !== 'green' && colorOf(owner) === 'green') spread(owner, e.id, eventScope);
  }

  const topicColors: Record<string, Color> = {};
  for (const t of master.topics) topicColors[t.key] = colorOf(t);
  const hints = new Set<string>();
  for (const t of master.topics) {
    if (topicColors[t.key] !== 'red') continue;
    for (const n of t.needs) {
      const need = topics.get(n);
      if (need && !grayForStudent(need) && (topicColors[n] === 'white' || topicColors[n] === 'yellow')) hints.add(n);
    }
  }
  return { skills, topics: topicColors, hints: [...hints].sort(), unknownEvents };
}
