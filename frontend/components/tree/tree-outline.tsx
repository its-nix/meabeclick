"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BUBBLE_CLASS, COLOR_NAME } from "@/lib/tree/color-classes";
import { ancestorsOf, visibleRows } from "@/lib/tree/outline";
import type { TreeStrandView, TreeTopicView } from "@/lib/server/views/tree";
import { cn } from "@/lib/utils";
import { TREE_COPY, fill } from "./copy";

/** Each level's step inwards; deep levels stop stepping, so long names keep their width. */
const STEP = 14, MAX_STEPS = 6;

/**
 * The map on a phone: the strand's main goals, each opening its next level under it. The page scrolls; nothing
 * scrolls sideways or zooms. Mount it with the strand as its key: each strand starts closed, except on the way to
 * `target`, the main copy a 🔗 row jumped to.
 */
export function TreeOutline({ strand, topics, target, onSelect, onJump }: {
  strand: TreeStrandView; topics: Record<string, TreeTopicView>; target: string | null;
  onSelect: (key: string) => void; onJump: (key: string) => void;
}) {
  const nodes = strand.layout.nodes;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(target === null ? [] : ancestorsOf(nodes, target)));
  const [goal, setGoal] = useState<string | null>(target);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (goal === null) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-row="${goal}"]`);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector("button")?.focus({ preventScroll: true });
    setGoal(null);
  }, [goal]);

  const reveal = (id: string) => {
    setOpen(o => new Set([...o, ...ancestorsOf(nodes, id)]));
    setGoal(id);
  };
  const toggle = (id: string) => setOpen(o => {
    const next = new Set(o);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const press = (row: { node: { id: string; topicKey: string; copy: boolean }; expandable: boolean }) => {
    if (row.expandable) return toggle(row.node.id);
    if (!row.node.copy) return onSelect(row.node.topicKey);
    const here = nodes.find(n => n.topicKey === row.node.topicKey && !n.copy);
    if (here) reveal(here.id);
    else onJump(row.node.topicKey);
  };

  return (
    <div className="space-y-3">
      {strand.focus !== null && (
        <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => reveal(strand.focus!)}>{TREE_COPY.toGrade}</Button>
      )}
      <ul ref={list} className="space-y-2">
        {visibleRows(nodes, open).map(row => {
          const { node } = row;
          const t = topics[node.topicKey];
          if (!t) return null;
          return (
            <li key={node.id} data-row={node.id} style={{ marginInlineStart: Math.min(node.depth, MAX_STEPS) * STEP }}
              className={cn("flex items-stretch border border-border bg-card", node.copy && "border-dashed", row.open && "border-primary")}>
              <button type="button" onClick={() => press(row)} aria-expanded={row.expandable ? row.open : undefined}
                aria-haspopup={!row.expandable && !node.copy ? "dialog" : undefined}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-none px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-full border-2 text-lg", BUBBLE_CLASS[t.color])}>{t.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug font-semibold break-words">{t.title}{node.copy && <span aria-hidden> 🔗</span>}</span>
                  <span className="block text-sm text-muted-foreground">
                    {t.grades}{t.grades ? " · " : ""}{COLOR_NAME[t.color]}{t.hint ? ` · ${TREE_COPY.hint}` : ""}
                  </span>
                  {node.copy && <span className="sr-only">{fill(TREE_COPY.copyBadge, { title: t.title })}</span>}
                </span>
                {row.expandable && <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-primary", row.open && "rotate-180")} />}
              </button>
              <button type="button" aria-label={fill(TREE_COPY.details, { title: t.title })} aria-haspopup="dialog" onClick={() => onSelect(node.topicKey)}
                className="flex w-12 shrink-0 items-center justify-center rounded-none border-s border-border text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Info aria-hidden className="size-5" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
