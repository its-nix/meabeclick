"use client";

// The student decides what they knew, so nothing is graded, sent or saved here.
import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { MathText } from "@/components/math-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Flashcard } from "@/lib/practice/formats";
import { cn } from "@/lib/utils";
import { PRACTICE_COPY as C } from "../../copy";
import { Filled } from "../../filled";
import styles from "./cards-player.module.css";

const face = cn(styles.face, "min-h-64 w-full items-center justify-center gap-4 px-5 py-8 text-center sm:min-h-72 sm:px-8");

export function CardsPlayer({ cards }: { cards: Flashcard[] }) {
  /** The cards still to know, the one on show first. One not known yet goes to the end. */
  const [queue, setQueue] = useState(cards);
  const [missed, setMissed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [turn, setTurn] = useState(0);
  const focus = useRef<HTMLElement | null>(null);
  const show = (element: HTMLElement | null) => { focus.current = element; };
  const card = queue[0];

  // The button that was pressed is gone after each step: keep the keyboard and the screen reader on the card.
  useEffect(() => {
    if (turn > 0) focus.current?.focus({ preventScroll: true });
  }, [turn]);

  function step(next: { queue?: Flashcard[]; open: boolean }) {
    if (next.queue) setQueue(next.queue);
    setOpen(next.open);
    setTurn(turn + 1);
  }

  function answer(knew: boolean) {
    if (!knew) setMissed(new Set([...missed, card.id]));
    step({ queue: knew ? queue.slice(1) : [...queue.slice(1), card], open: false });
  }

  if (!card) {
    return (
      <Card data-cards-done className="items-center gap-4 px-4 py-8 text-center sm:px-8 sm:py-12">
        <h2 ref={show} tabIndex={-1} className="text-2xl font-extrabold focus:outline-none">{C.cardsDone}</h2>
        <p className="text-lg font-medium"><Filled text={C.cardsResult} values={{ k: cards.length - missed.size, total: cards.length }} /></p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" onClick={() => { setMissed(new Set()); step({ queue: cards, open: false }); }}><RotateCcw aria-hidden="true" /> {C.playAgain}</Button>
          <Button asChild><a href="/student/practice">{C.backLink}</a></Button>
        </div>
      </Card>
    );
  }

  const known = cards.length - queue.length;
  return <>
    <div className="mb-2 flex items-center gap-4 sm:mb-3">
      <span className="shrink-0 text-sm font-bold"><Filled text={C.cardsProgress} values={{ k: known, total: cards.length }} /></span>
      <div className="h-2 min-w-0 flex-1 bg-border" aria-hidden="true">
        <div className="h-full bg-[var(--chart-positive)]" style={{ width: `${(known / cards.length) * 100}%` }} />
      </div>
    </div>
    {open ? (
      <Card key={turn} ref={show} tabIndex={-1} data-card-back className={cn(face, "focus:outline-none")}>
        <p className="text-sm text-muted-foreground"><MathText text={card.front} /></p>
        <div>
          <p className="text-sm font-semibold text-primary">{C.cardsAnswer}</p>
          <p className="mt-1 text-xl leading-relaxed font-semibold"><MathText text={card.back} /></p>
        </div>
      </Card>
    ) : (
      <button key={turn} type="button" ref={show} data-card-front onClick={() => step({ open: true })}
        className={cn(face, "flex cursor-pointer flex-col border border-border bg-card shadow-paper hover:border-primary")}>
        <span className="text-2xl leading-relaxed font-bold"><MathText text={card.front} /></span>
        <span className="text-sm font-semibold text-primary">{C.cardsShow}</span>
      </button>
    )}
    {/* The place of the two answers is kept, so the card does not jump. */}
    <div className={cn("mt-4 grid grid-cols-2 gap-3", !open && "invisible")}>
      <Button type="button" size="lg" variant="outline" onClick={() => answer(false)}><RotateCcw aria-hidden="true" /> {C.cardsNotYet}</Button>
      <Button type="button" size="lg" onClick={() => answer(true)}><Check aria-hidden="true" /> {C.cardsKnew}</Button>
    </div>
  </>;
}
