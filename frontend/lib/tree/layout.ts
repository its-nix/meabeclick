/**
 * One strand's display tree on a grid. Leaves take consecutive columns in depth-first order, a parent is
 * centered over its first and last child, and rows are depths with the roots on top. Because every subtree
 * owns a contiguous run of columns, no two lines cross. Pure; the view mirrors the columns for RTL.
 */
import type { DisplayNode } from './unfold.ts';

export interface LaidNode { id: string; topicKey: string; copy: boolean; column: number; depth: number; parent: string | null }
/** nodes are in depth-first preorder. */
export interface StrandLayout { nodes: LaidNode[]; columns: number; rows: number }

export function layoutStrand(roots: DisplayNode[]): StrandLayout {
  const nodes: LaidNode[] = [];
  let leaves = 0, rows = 0;
  const place = (n: DisplayNode, id: string, depth: number, parent: string | null): number => {
    const laid: LaidNode = { id, topicKey: n.topicKey, copy: n.copy, column: 0, depth, parent };
    nodes.push(laid);
    rows = Math.max(rows, depth + 1);
    if (!n.children.length) {
      laid.column = leaves++;
    } else {
      const columns = n.children.map((c, i) => place(c, `${id}.${i}`, depth + 1, id));
      laid.column = (columns[0] + columns[columns.length - 1]) / 2;
    }
    return laid.column;
  };
  roots.forEach((r, i) => place(r, String(i), 0, null));
  return { nodes, columns: leaves, rows };
}

/** The main bubble at the student's grade that sits highest, then furthest to the start; null when none is. */
export function focusNode(layout: StrandLayout, atGrade: (topicKey: string) => boolean): string | null {
  let best: LaidNode | null = null;
  for (const n of layout.nodes) {
    if (n.copy || !atGrade(n.topicKey)) continue;
    if (!best || n.depth < best.depth || (n.depth === best.depth && n.column < best.column)) best = n;
  }
  return best?.id ?? null;
}
