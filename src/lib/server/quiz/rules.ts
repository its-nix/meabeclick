import type {SkillStatus} from '../../plan-status.ts';
import {UNSURE, type Outcome, type Signal, type SignalCounts, type Tree, type TreeNode} from './types.ts';

export function branches(node: TreeNode) {
  return [...node.options, {...UNSURE, signal: 'unsure' as const, next: node.unsure.next}];
}

export function countSignals(steps: readonly {skillRef: string; signal: Signal}[]): SignalCounts {
  const counts: SignalCounts = Object.create(null);
  for (const {skillRef, signal} of steps) {
    const skill = counts[skillRef] ??= {};
    skill.asked = (skill.asked ?? 0) + 1;
    skill[signal] = (skill[signal] ?? 0) + 1;
  }
  return counts;
}

export function matchingOutcomes(tree: Tree, steps: readonly {skillRef: string; signal: Signal}[]): Outcome[] {
  // The introductory questions supply evidence, but the diagnostic rules use the comparable suffix.
  const counts = countSignals(steps.slice(-3));
  return tree.outcomes.filter(outcome => outcome.when.every(({skillRef, signal, min, max}) => {
    const count = counts[skillRef]?.[signal] ?? 0;
    return count >= (min ?? 0) && count <= (max ?? Infinity);
  }));
}

export function shortEntry(tree: Tree, statuses: ReadonlyMap<string, SkillStatus>): string {
  const entry = Object.keys(tree.entryNodes).find(id =>
    tree.entryNodes[id].select.every(({skillRef, statusIn}) => statusIn.includes(statuses.get(skillRef) ?? 'not_checked')));
  if (!entry) throw Error('missing short quiz entry');
  return entry;
}
