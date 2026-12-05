"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Eye, Flag, Lightbulb, RotateCcw, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { mathText } from "../../../src/lib/learning/math";
import styles from "./sample-quiz.module.css";

type Round = { id: string; title: string; prompt: string; givens: string; kind: string; options: string[] };
type Action = "attempt" | "hint" | "solution";
type Feedback = { message: string; kind: "correct" | "retry" | "help" | "error" };
type RoundState = {
  input: string | number;
  feedback?: Feedback;
  correctChoice?: number;
  wrongChoice?: number;
  attempted: boolean;
  score?: "first" | "assisted";
};

const emptyRound: RoundState = { input: "", attempted: false };
const inputClass = "w-full rounded-lg border border-input bg-card px-3 py-2 placeholder:text-muted-foreground";
const networkError = "החיבור לא הצליח. התשובה נשארה כאן; נסו שוב.";

function Formula({ text }: { text: string }) {
  return <span className="wrap-break-word [&_.learning-math]:inline-block [&_.learning-math]:max-w-full [&_.learning-math]:overflow-x-auto [&_.learning-math]:align-middle" dangerouslySetInnerHTML={{ __html: mathText(text) }} />;
}

export function SampleQuiz({ rounds, version }: { rounds: Round[]; version: string }) {
  const [index, setIndex] = useState(0);
  const [roundStates, setRoundStates] = useState<Record<string, RoundState>>({});
  const [pending, setPending] = useState(false);
  const sessionReady = useRef(false);
  const questionHeading = useRef<HTMLHeadingElement>(null);
  const shouldFocus = useRef(false);
  const round = rounds[index];
  const draftKey = round?.kind === "reasoning" ? `visual-draft:${version}:${round.id}` : null;
  const state = roundStates[round?.id] ?? emptyRound;
  const done = index === rounds.length;
  const last = index === rounds.length - 1;
  const position = Math.min(index + 1, rounds.length);

  useEffect(() => {
    if (shouldFocus.current) {
      questionHeading.current?.focus({ preventScroll: true });
      shouldFocus.current = false;
    }
  }, [index]);

  useEffect(() => {
    if (!draftKey || !round) return;
    try {
      const draft = localStorage.getItem(draftKey);
      if (draft !== null) {
        setRoundStates(previous => previous[round.id] ? previous : { ...previous, [round.id]: { ...emptyRound, input: draft } });
      }
    } catch {
      // The draft still works during this run when storage is unavailable.
    }
  }, [draftKey, round]);

  function changeInput(input: RoundState["input"]) {
    setRoundStates(previous => ({ ...previous, [round.id]: { ...state, input, wrongChoice: undefined } }));
    if (draftKey) {
      try { localStorage.setItem(draftKey, String(input)); } catch { /* Storage is optional. */ }
    }
  }

  function move(next: number) {
    shouldFocus.current = true;
    setIndex(next);
  }

  async function grade(action: Action) {
    if (pending) return;
    if (action === "attempt" && String(state.input).trim() === "") {
      setRoundStates(previous => ({ ...previous, [round.id]: { ...state, feedback: { kind: "error", message: "בחרו או הקלידו תשובה כדי לנסות." } } }));
      return;
    }
    setPending(true);
    let next: RoundState;
    try {
      if (!sessionReady.current) {
        const session = await fetch("/api/sample-game", { cache: "no-store" });
        if (!session.ok) throw new Error("Sample quiz session unavailable");
        sessionReady.current = true;
      }
      const response = await fetch("/api/sample-game", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version, taskId: round.id, action, input: state.input, eventId: crypto.randomUUID() }),
      });
      const result: { correct?: boolean | null; message?: string; error?: string } = await response.json();
      if (!response.ok) {
        if (response.status === 409) sessionReady.current = false;
        next = { ...state, feedback: { kind: "error", message: result.error ?? networkError } };
      } else {
        const kind = round.kind === "reasoning" ? "help" : result.correct === true ? "correct" : result.correct === false ? "retry" : "help";
        next = { ...state, attempted: true, feedback: { kind, message: result.message ?? "" } };
        if (kind === "correct") {
          next.score ??= state.attempted ? "assisted" : "first";
          if (typeof state.input === "number") next.correctChoice = state.input;
        }
        if (kind === "retry" && typeof state.input === "number") next.wrongChoice = state.input;
      }
    } catch {
      next = { ...state, feedback: { kind: "error", message: networkError } };
    }
    setRoundStates(previous => ({ ...previous, [round.id]: next }));
    setPending(false);
  }

  const score = Object.values(roundStates);
  const first = score.filter(item => item.score === "first").length;
  const assisted = score.filter(item => item.score === "assisted").length;
  const ratio = (first + assisted * 0.5) / rounds.length;
  const stars = ratio >= 0.85 ? 3 : ratio >= 0.5 ? 2 : 1;

  return <>
    <div className="mb-2 flex items-center justify-between gap-4 sm:mb-3">
      <span className="shrink-0 text-sm font-bold" aria-current={done ? undefined : "step"} data-game-position>
        {done ? "החידון הסתיים" : `שאלה ${position} מתוך ${rounds.length}`}
      </span>
      <ol className="flex min-w-0 flex-1 gap-1 sm:gap-1.5" aria-hidden="true">
        {rounds.map(({ id }, step) => <li key={id} className={cn("h-2 min-w-0 flex-1 rounded-full", roundStates[id]?.score ? "bg-[var(--chart-positive)]" : step === index ? "bg-primary" : "bg-border")} data-dot={step} />)}
      </ol>
    </div>
    {done ? <Card data-game-done className="items-center gap-4 px-4 py-8 text-center sm:px-8 sm:py-12">
      <div className={cn("flex gap-2", styles.award)} aria-label={`${stars} כוכבים מתוך 3`} role="img">
        {[1, 2, 3].map(star => <Star key={star} aria-hidden="true" className={cn("size-8", star <= stars ? "fill-current text-[var(--chart-secondary)]" : "text-muted-foreground")} />)}
      </div>
      <h2 ref={questionHeading} tabIndex={-1} className="text-3xl font-extrabold focus:outline-none">סיימתם!</h2>
      <div className="flex flex-wrap justify-center gap-x-8 gap-y-2 text-sm font-medium text-muted-foreground">
        <span><b data-count-first className="text-foreground">{first}</b> בניסיון ראשון</span>
        <span><b data-count-assist className="text-foreground">{assisted}</b> בעזרה</span>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="outline" data-game-restart onClick={() => { setRoundStates({}); move(0); }}><RotateCcw aria-hidden="true" /> מההתחלה</Button>
        <Button asChild><a href="/booking">הזמנת שיעור</a></Button>
      </div>
    </Card> : <Card data-round={index} className="gap-0 py-0">
      <form className="flex flex-col" data-task={round.id} aria-labelledby="sample-question" onSubmit={event => { event.preventDefault(); void grade("attempt"); }}>
        <div className="space-y-2.5 px-4 pt-3 pb-3 sm:space-y-4 sm:px-6 sm:pt-6 sm:pb-4">
          <div>
            <h2 id="sample-question" ref={questionHeading} tabIndex={-1} className="text-lg leading-snug font-bold focus:outline-none sm:text-xl">{round.title}</h2>
            <p className="text-base sm:mt-1 sm:text-lg"><Formula text={round.prompt} /></p>
          </div>
          <p className="rounded-lg border border-border bg-muted px-3 py-2 text-center font-medium sm:px-4 sm:py-3 sm:text-lg"><Formula text={round.givens} /></p>
          {round.kind === "choice" ? <div role="group" aria-label="אפשרויות לתשובה" className="grid gap-1.5 sm:grid-flow-col sm:auto-cols-fr sm:gap-2">
            {round.options.map((option, choice) => {
              const selected = state.input === choice;
              const correct = state.correctChoice === choice;
              const wrong = state.wrongChoice === choice;
              return <Button key={choice} type="button" variant="outline" className={cn("min-w-0 justify-start px-3 text-start text-base sm:justify-center", selected && "border-primary bg-secondary text-primary", correct && "border-[var(--chart-positive)] text-[var(--chart-positive)]", wrong && "border-destructive text-destructive")} data-choice={choice} aria-pressed={selected} disabled={pending} onClick={() => changeInput(choice)}>
                <Formula text={option} />
                {correct && <Check aria-hidden="true" className={styles.correctMark} />}
              </Button>;
            })}
          </div> : round.kind === "number" ? <input className={cn(inputClass, "min-h-11 sm:max-w-xs")} data-number="" inputMode="decimal" dir="ltr" aria-label="התשובה שלי" placeholder="1/2 או 0.5" maxLength={80} readOnly={pending} value={state.input} onChange={event => changeInput(event.target.value)} /> : <textarea className={inputClass} rows={2} aria-label="הנימוק שלי" placeholder="כתבו כאן…" maxLength={2000} readOnly={pending} value={state.input} onChange={event => changeInput(event.target.value)} />}
          <div role="status" aria-live="polite" data-task-feedback="" data-result={state.feedback?.kind} className={cn("text-sm", !state.feedback && "sr-only", state.feedback?.kind === "correct" && "text-[var(--chart-positive)]", state.feedback?.kind === "error" && "text-destructive")}>
            {state.feedback && <Formula text={state.feedback.message} />}
          </div>
        </div>
        <div className="border-t border-border px-4 sm:px-6">
          <div className="flex items-center justify-between gap-2 pt-2 sm:pt-3">
            <Button type="button" variant="outline" size="icon" data-prev-round="" aria-label="לשאלה הקודמת" title="לשאלה הקודמת" disabled={index === 0 || pending} onClick={() => move(index - 1)}><ArrowRight aria-hidden="true" /></Button>
            <Button type="submit" data-task-action="attempt" aria-label={round.kind === "reasoning" ? "שליחה למורה" : "בדיקת התשובה"} disabled={pending} className="grow sm:grow-0"><Check aria-hidden="true" />{round.kind === "reasoning" ? "שליחה למורה" : "בדיקת התשובה"}</Button>
            <Button type="button" variant="outline" size="icon" data-next-round="" aria-label={last ? "סיום" : "לשאלה הבאה"} title={last ? "סיום" : "לשאלה הבאה"} disabled={pending} onClick={() => move(index + 1)}>{last ? <Flag aria-hidden="true" /> : <ArrowLeft aria-hidden="true" />}</Button>
          </div>
          <div className="flex flex-wrap justify-center gap-x-2 pb-1 sm:pb-2">
            <Button type="button" variant="ghost" data-task-action="hint" aria-label="רמז" disabled={pending} onClick={() => void grade("hint")}><Lightbulb aria-hidden="true" /> רמז</Button>
            <Button type="button" variant="ghost" data-task-action="solution" aria-label="הצגת הפתרון" disabled={pending} onClick={() => void grade("solution")}><Eye aria-hidden="true" /> הצגת הפתרון</Button>
          </div>
        </div>
      </form>
    </Card>}
  </>;
}
