import { handle } from '../db.ts';

/**
 * Prepopulating the report form from the lesson's own plan: each authored
 * objective is matched to at most one skill of this student's plan, so the
 * form can open with the planned objectives covered and their skills ticked.
 *
 * Coverage only. An assessment (how well it was understood) is never derived
 * here — that stays the tutor's own judgment.
 *
 * Matching mirrors native-learning/results.ts (resolveSkillNode): the plan
 * node's key equal to the objective id first, otherwise exactly one skill with
 * the same NFKC-normalized title. Ambiguity maps to nothing.
 */
const norm = (s: unknown) => String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');

export function objectiveSkillMap(
  objectives: readonly { id: string; title: string }[],
  skills: readonly { id: number; key: string; title: string }[],
): Record<string, number | null> {
  return Object.fromEntries(objectives.map(objective => {
    const byKey = skills.filter(skill => skill.key === objective.id);
    const title = norm(objective.title);
    const matches = byKey.length ? byKey : title ? skills.filter(skill => norm(skill.title) === title) : [];
    return [objective.id, matches.length === 1 ? matches[0].id : null];
  }));
}

/** The distinct mapped skills, in objective order. */
export function prepopulatedSkillIds(map: Record<string, number | null>): number[] {
  return [...new Set(Object.values(map).filter((id): id is number => id !== null))];
}

export function planObjectiveSkills(planId: number, objectives: readonly { id: string; title: string }[]) {
  const skills = handle().prepare(
    "SELECT id, key, title FROM plan_nodes WHERE plan_id = ? AND kind = 'skill' AND visibility <> 'hidden'"
  ).all(planId) as { id: number; key: string; title: string }[];
  return objectiveSkillMap(objectives, skills);
}
