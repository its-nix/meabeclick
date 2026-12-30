/** The phone's map: one strand's laid-out nodes as rows, each opening its next level in place. Pure. */
import type { LaidNode } from './layout.ts';

export interface OutlineRow { node: LaidNode; expandable: boolean; open: boolean }

/** The ids above a node, nearest first. */
export function ancestorsOf(nodes: LaidNode[], id: string): string[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const out: string[] = [];
  for (let p = byId.get(id)?.parent ?? null; p !== null; p = byId.get(p)?.parent ?? null) out.push(p);
  return out;
}

/** The rows on screen, in preorder: a node shows when every parent above it is open. */
export function visibleRows(nodes: LaidNode[], open: ReadonlySet<string>): OutlineRow[] {
  const parents = new Set(nodes.map(n => n.parent));
  const shown = new Set<string>();
  const rows: OutlineRow[] = [];
  for (const node of nodes) {
    if (node.parent !== null && !(shown.has(node.parent) && open.has(node.parent))) continue;
    shown.add(node.id);
    const expandable = parents.has(node.id);
    rows.push({ node, expandable, open: expandable && open.has(node.id) });
  }
  return rows;
}
