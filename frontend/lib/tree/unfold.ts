/**
 * Turns one strand of the master tree (a DAG) into a strict display tree:
 * every bubble hangs from one parent, and a topic needed in several places
 * appears once unfolded (its main copy) and folded everywhere else
 * (spec: "The tree on screen").
 */
import { topicMinGrade, type MasterTopic, type MasterTree, type StrandKey } from './master.ts';

export interface DisplayNode { topicKey: string; copy: boolean; children: DisplayNode[] }

export function unfoldStrand(tree: MasterTree, strand: StrandKey): DisplayNode[] {
  const byKey = new Map(tree.topics.map(t => [t.key, t]));
  // Advanced first: higher earliest grade, then key.
  const order = (keys: string[]) => keys
    .map(k => byKey.get(k))
    .filter((t): t is MasterTopic => !!t)
    .sort((a, b) => topicMinGrade(b) - topicMinGrade(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const inStrand = tree.topics.filter(t => t.strand === strand);
  const neededInStrand = new Set(inStrand.flatMap(t => t.needs));
  const roots = order(inStrand.filter(t => !neededInStrand.has(t.key)).map(t => t.key));

  const main = new Set<string>();
  const visit = (t: MasterTopic): DisplayNode => {
    if (t.strand !== strand || main.has(t.key)) return { topicKey: t.key, copy: true, children: [] };
    main.add(t.key);
    return { topicKey: t.key, copy: false, children: order(t.needs).map(visit) };
  };
  return roots.map(visit);
}
