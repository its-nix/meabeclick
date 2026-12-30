"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { BUBBLE_CLASS, COLOR_MEANING, COLOR_NAME, DOT_CLASS } from "@/lib/tree/color-classes";
import type { Color } from "@/lib/tree/colors";
import type { LaidNode } from "@/lib/tree/layout";
import type { StrandKey } from "@/lib/tree/master";
import type { TreeTopicView, TreeViewData } from "@/lib/server/views/tree";
import { cn } from "@/lib/utils";
import { TREE_COPY, fill } from "./copy";
import { TreeOutline } from "./tree-outline";
import { TreeSheet } from "./tree-sheet";

/** One grid cell: a 64 px bubble, then the title and grades under it. */
const CELL_W = 104, CELL_H = 136, BUBBLE = 64, BUBBLE_TOP = 8;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5];

/**
 * A bubble and, for a folded copy, its own 🔗 button beside it, outside the bubble's circle (never inside it).
 * left mirrors the column, so the first root sits on the right.
 */
function Bubble({ node, topic, columns, selected, onSelect, onJump }: {
  node: LaidNode; topic: TreeTopicView; columns: number; selected: boolean;
  onSelect: (key: string) => void; onJump: (key: string) => void;
}) {
  const left = (columns - 1 - node.column) * CELL_W;
  const label = `${topic.title}, ${COLOR_NAME[topic.color]}${topic.hint ? `, ${TREE_COPY.hint}` : ""}`;
  return (
    <div className="absolute" style={{ left, top: node.depth * CELL_H, width: CELL_W, height: CELL_H }} data-node={node.id}>
      <button type="button" aria-label={label} aria-haspopup="dialog" onClick={() => onSelect(topic.key)}
        className="flex h-full w-full flex-col items-center rounded-none px-1 pt-2 outline-none focus-visible:ring-2 focus-visible:ring-ring" dir="rtl">
        <span className={cn(
          "relative flex size-16 shrink-0 items-center justify-center rounded-full border-2 text-2xl",
          BUBBLE_CLASS[topic.color], node.copy ? "border-dashed" : "border-solid",
          selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
        )}>
          <span aria-hidden>{topic.emoji}</span>
          {topic.hint && (
            <span aria-hidden className="absolute -top-1 -end-1 flex size-5 items-center justify-center rounded-full border-2 border-card bg-primary text-xs font-bold text-primary-foreground">?</span>
          )}
        </span>
        <span className="mt-1 line-clamp-2 text-center text-xs leading-tight font-semibold">{topic.title}</span>
        <span className="text-center text-[11px] leading-tight text-muted-foreground">{topic.grades}</span>
      </button>
      {node.copy && (
        <button type="button" aria-label={fill(TREE_COPY.copyBadge, { title: topic.title })} onClick={() => onJump(topic.key)}
          className="absolute top-0 flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: -20 }}>
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full border border-border bg-card text-sm shadow-sm">🔗</span>
        </button>
      )}
    </div>
  );
}

function Lines({ nodes, columns, width, height }: { nodes: LaidNode[]; columns: number; width: number; height: number }) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const x = (n: LaidNode) => (columns - 1 - n.column) * CELL_W + CELL_W / 2;
  return (
    <svg aria-hidden className="absolute inset-0 text-input" width={width} height={height}>
      {nodes.map(n => {
        const p = n.parent === null ? undefined : byId.get(n.parent);
        if (!p) return null;
        return <line key={n.id} x1={x(p)} y1={p.depth * CELL_H + CELL_H - 4} x2={x(n)} y2={n.depth * CELL_H + BUBBLE_TOP}
          stroke="currentColor" strokeWidth={2} />;
      })}
    </svg>
  );
}

/** The map: drawn as a tree from 640 px up, and as a list that opens level by level on a phone. */
export function TreeView({ data, editable }: { data: TreeViewData; editable?: { overrideUrl: string } }) {
  const [strandKey, setStrandKey] = useState<StrandKey | null>(data.initialStrand);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  /** Where a jump from another strand lands on the phone's list. */
  const [landing, setLanding] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const strand = data.strands.find(s => s.key === strandKey) ?? data.strands[0];

  const scrollTo = useCallback((id: string | null, smooth = false) => {
    const box = scroller.current;
    if (!box || !strand || id === null) return;
    const node = strand.layout.nodes.find(n => n.id === id);
    if (!node) return;
    const width = strand.layout.columns * CELL_W * zoom;
    const offset = Math.max(0, box.clientWidth - width); // the canvas sits at the right of a wider box
    const x = offset + ((strand.layout.columns - 1 - node.column) * CELL_W + CELL_W / 2) * zoom;
    const y = (node.depth * CELL_H + BUBBLE_TOP + BUBBLE / 2) * zoom;
    box.scrollTo({ left: x - box.clientWidth / 2, top: y - box.clientHeight / 2, behavior: smooth ? "smooth" : "auto" });
  }, [strand, zoom]);

  // On mount and on each tab change: the strand's own bubble at the student's grade, or a jump's main copy.
  useLayoutEffect(() => {
    if (!target) scrollTo(strand?.focus ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strand?.key]);
  useEffect(() => { if (target) { scrollTo(target, true); setTarget(null); } }, [target, scrollTo]);

  if (!strand) return <p className="text-muted-foreground">{TREE_COPY.emptyStrands}</p>;

  const topic = selected ? data.topics[selected] ?? null : null;
  const width = strand.layout.columns * CELL_W, height = strand.layout.rows * CELL_H;

  const select = (key: string) => { setSelected(key); setSheetOpen(true); };
  const openStrand = (key: StrandKey) => { setLanding(null); setStrandKey(key); };
  const jump = (key: string) => {
    for (const s of data.strands) {
      const main = s.layout.nodes.find(n => n.topicKey === key && !n.copy);
      if (!main) continue;
      setSelected(key);
      setStrandKey(s.key);
      setTarget(main.id);
      setLanding(main.id);
      return;
    }
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = data.strands.length - 1;
    // Right to left: the next tab is on the left.
    const next = e.key === "ArrowLeft" ? (i === last ? 0 : i + 1) : e.key === "ArrowRight" ? (i === 0 ? last : i - 1)
      : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (next === null) return;
    e.preventDefault();
    openStrand(data.strands[next].key);
    tabs.current[next]?.focus();
  };
  const zoomAt = ZOOMS.indexOf(zoom);

  return (
    <div className="space-y-3">
      <details className="rounded-none border border-border bg-card px-3 py-2">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">{TREE_COPY.legendSummary}</summary>
        <ul className="mt-2 space-y-1">
          {(Object.keys(COLOR_MEANING) as Color[]).map(c => (
            <li key={c} className="flex items-center gap-2">
              <span aria-hidden className={cn("inline-block size-3 shrink-0 rounded-full", DOT_CLASS[c])} />
              <span>{COLOR_MEANING[c]}</span>
            </li>
          ))}
        </ul>
      </details>

      <div role="tablist" aria-label={TREE_COPY.strandsLabel} className="flex flex-wrap gap-1 pb-1 sm:flex-nowrap sm:overflow-x-auto">
        {data.strands.map((s, i) => (
          <button key={s.key} ref={el => { tabs.current[i] = el; }} type="button" role="tab" id={`strand-tab-${s.key}`}
            aria-selected={s.key === strand.key} aria-controls="strand-panel" tabIndex={s.key === strand.key ? 0 : -1}
            onClick={() => openStrand(s.key)} onKeyDown={e => onTabKey(e, i)}
            className={cn(
              "min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
              s.key === strand.key ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-accent",
            )}>
            {s.title}
          </button>
        ))}
      </div>

      <div className="hidden flex-wrap items-center gap-2 sm:flex">
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={zoomAt <= 0} onClick={() => setZoom(ZOOMS[zoomAt - 1])}>
          {TREE_COPY.zoomOut}
        </Button>
        <span className="min-w-12 text-center text-sm tabular-nums" aria-live="polite"><bdi>{Math.round(zoom * 100)}%</bdi></span>
        <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={zoomAt >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zoomAt + 1])}>
          {TREE_COPY.zoomIn}
        </Button>
        {strand.focus && (
          <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => scrollTo(strand.focus, true)}>
            {TREE_COPY.backToGrade}
          </Button>
        )}
      </div>

      <div id="strand-panel" role="tabpanel" aria-labelledby={`strand-tab-${strand.key}`}>
        <div className="sm:hidden">
          <TreeOutline key={strand.key} strand={strand} topics={data.topics} target={landing} onSelect={select} onJump={jump} />
        </div>
        <div ref={scroller} dir="ltr"
          className="relative hidden sm:block max-h-[65dvh] min-h-64 overflow-auto overscroll-contain border border-border bg-background">
          <div className="relative" style={{ width: width * zoom, height: height * zoom, marginLeft: "auto" }}>
            <div className="absolute top-0 right-0" style={{ width, height, transform: `scale(${zoom})`, transformOrigin: "top right" }}>
              <Lines nodes={strand.layout.nodes} columns={strand.layout.columns} width={width} height={height} />
              {strand.layout.nodes.map(n => {
                const t = data.topics[n.topicKey];
                return t ? (
                  <Bubble key={n.id} node={n} topic={t} columns={strand.layout.columns} selected={selected === n.topicKey}
                    onSelect={select} onJump={jump} />
                ) : null;
              })}
            </div>
          </div>
        </div>
      </div>

      <TreeSheet topic={topic} open={sheetOpen} onOpenChange={setSheetOpen} editable={editable} />
    </div>
  );
}
