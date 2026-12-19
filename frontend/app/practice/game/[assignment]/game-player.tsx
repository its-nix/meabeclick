"use client";

// Ported from app/sample-game/sample-quiz.tsx. The server grades every attempt and keeps the score;
// the browser only gets each round's text and options.
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Eye, Flag, Lightbulb, RotateCcw } from "lucide-react";
import { MathText } from "@/components/math-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { PublicRound } from "@/lib/server/practice/play";
import { cn } from "@/lib/utils";
import { PRACTICE_COPY as C, type PracticeCopyKey } from "../../copy";
import { Filled } from "../../filled";

type Action = "attempt" | "hint" | "solution";
type Feedback = { message: string; kind: "correct" | "retry" | "help" | "error"; math: boolean };
type RoundState = { input: string | number; feedback?: Feedback; correctChoice?: number; wrongChoice?: number; attempted: boolean };
type Finished = { correct: number; total: number; passed: boolean };

/** What each refusal from the game routes shows. */
const ERRORS: Readonly<Record<string, PracticeCopyKey>> = {
  "not-found": "gameUnavailable",
  forbidden: "gameUnavailable",
  rate: "gameRate",
  stale: "gameStale",
  invalid: "gameStale",
  "attempt-first": "answerFirst",
  unavailable: "gameUnavailable",
};

const emptyRound: RoundState = { input: "", attempted: false };
const inputClass = "w-full rounded-lg border border-input bg-card px-3 py-2 placeholder:text-muted-foreground";
const error = (key: PracticeCopyKey): Feedback => ({ kind: "error", message: C[key], math: false });

async function post(url: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { ok: response.ok, data };
}

export function GamePlayer({ assignmentId, rounds, needed }: { assignmentId: number; rounds: PublicRound[]; needed: number }) {
  const [index, setIndex] = useState(0);
  const [roundStates, setRoundStates] = useState<Record<string, RoundState>>({});
  const [pending, setPending] = useState(false);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [missing, setMissing] = useState(0);
  const playId = useRef<number | null>(null);
  const questionHeading = useRef<HTMLHeadingElement>(null);
  const shouldFocus = useRef(false);
  const round = rounds[index];
  const state = roundStates[round?.id] ?? emptyRound;
  const last = index === rounds.length - 1;
  const done = showDone && finished !== null;
  const unanswered = rounds.filter(r => !roundStates[r.id]?.attempted);

  useEffect(() => {
    if (shouldFocus.current) {
      questionHeading.current?.focus({ preventScroll: true });
      shouldFocus.current = false;
    }
  }, [index, done]);

  function changeInput(input: RoundState["input"]) {
    setRoundStates(previous => ({ ...previous, [round.id]: { ...state, input, wrongChoice: undefined } }));
  }

  function move(next: number) {
    shouldFocus.current = true;
    setMissing(0);
    setIndex(next);
  }

  function finish() {
    if (finished) {
      shouldFocus.current = true;
      setShowDone(true);
      return;
    }
    setMissing(unanswered.length);
  }

  function restart() {
    playId.current = null;
    setRoundStates({});
    setFinished(null);
    setShowDone(false);
    move(0);
  }

  async function grade(action: Action) {
    if (pending) return;
    if (action === "attempt" && String(state.input).trim() === "") {
      setRoundStates(previous => ({ ...previous, [round.id]: { ...state, feedback: error("answerFirst") } }));
      return;
    }
    setPending(true);
    let next: RoundState = state;
    try {
      if (playId.current === null) {
        const started = await post(`/practice/game/${assignmentId}/play`, {});
        if (!started.ok) throw Object.assign(new Error("refused"), { code: started.data.error });
        playId.current = Number(started.data.playId);
      }
      const reply = await post(`/practice/game/${assignmentId}/action`, {
        playId: playId.current, roundId: round.id, action, input: state.input, eventId: crypto.randomUUID(),
      });
      if (!reply.ok) throw Object.assign(new Error("refused"), { code: reply.data.error });
      const correct = reply.data.correct as boolean | null;
      const kind = correct === true ? "correct" : correct === false ? "retry" : "help";
      next = { ...state, attempted: state.attempted || action === "attempt", feedback: { kind, message: String(reply.data.message ?? ""), math: true } };
      if (kind === "correct" && typeof state.input === "number") next.correctChoice = state.input;
      if (kind === "retry" && typeof state.input === "number") next.wrongChoice = state.input;
      if (reply.data.finished) setFinished(reply.data.finished as Finished);
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      // A stale play is gone on the server: the next answer starts a new one. The input stays either way.
      if (code === "stale") playId.current = null;
      next = { ...state, feedback: error(typeof code === "string" ? ERRORS[code] ?? "gameUnavailable" : "noConnection") };
    }
    setRoundStates(previous => ({ ...previous, [round.id]: next }));
    setMissing(0);
    setPending(false);
  }

  if (done) {
    return (
      <Card data-game-done className="items-center gap-4 px-4 py-8 text-center sm:px-8 sm:py-12">
        <h2 ref={questionHeading} tabIndex={-1} className="text-3xl font-extrabold focus:outline-none">{finished.passed ? C.passedHeading : C.finishedHeading}</h2>
        <p className="text-lg font-medium"><Filled text={C.resultLine} values={{ correct: finished.correct, total: finished.total }} /></p>
        <p className="text-muted-foreground">{finished.passed ? C.passedLine : <Filled text={C.notPassedLine} values={{ needed }} />}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" data-game-restart onClick={restart}><RotateCcw aria-hidden="true" /> {C.playAgain}</Button>
          <Button asChild><a href="/student/practice">{C.backLink}</a></Button>
        </div>
      </Card>
    );
  }

  return <>
    <div className="mb-2 flex items-center justify-between gap-4 sm:mb-3">
      <span className="shrink-0 text-sm font-bold" aria-current="step" data-game-position>
        <Filled text={C.position} values={{ n: index + 1, total: rounds.length }} />
      </span>
      <ol className="flex min-w-0 flex-1 gap-1 sm:gap-1.5" aria-hidden="true">
        {rounds.map(({ id }, step) => <li key={id} className={cn("h-2 min-w-0 flex-1", roundStates[id]?.attempted ? "bg-[var(--chart-positive)]" : step === index ? "bg-primary" : "bg-border")} data-dot={step} />)}
      </ol>
    </div>
    <Card data-round={index} className="gap-0 py-0">
      <form className="flex flex-col" data-task={round.id} aria-labelledby="game-question" onSubmit={event => { event.preventDefault(); void grade("attempt"); }}>
        <div className="space-y-2.5 px-4 pt-3 pb-3 sm:space-y-4 sm:px-6 sm:pt-6 sm:pb-4">
          <div>
            <h2 id="game-question" ref={questionHeading} tabIndex={-1} className="text-lg leading-snug font-bold focus:outline-none sm:text-xl"><MathText text={round.title} /></h2>
            <p className="text-base sm:mt-1 sm:text-lg"><MathText text={round.prompt} /></p>
          </div>
          {round.givens && <p className="rounded-lg border border-border bg-muted px-3 py-2 text-center font-medium sm:px-4 sm:py-3 sm:text-lg"><MathText text={round.givens} /></p>}
          {round.kind === "choice" ? <div role="group" aria-label={C.choicesLabel} className="grid gap-1.5 sm:grid-flow-col sm:auto-cols-fr sm:gap-2">
            {round.options.map((option, choice) => {
              const selected = state.input === choice;
              const correct = state.correctChoice === choice;
              const wrong = state.wrongChoice === choice;
              return <Button key={choice} type="button" variant="outline" className={cn("min-w-0 justify-start px-3 text-start text-base sm:justify-center", selected && "border-primary bg-secondary text-primary", correct && "border-[var(--chart-positive)] text-[var(--chart-positive)]", wrong && "border-destructive text-destructive")} data-choice={choice} aria-pressed={selected} disabled={pending} onClick={() => changeInput(choice)}>
                <MathText text={option} />
                {correct && <Check aria-hidden="true" />}
              </Button>;
            })}
          </div> : <input className={cn(inputClass, "min-h-11 sm:max-w-xs")} data-number="" inputMode="decimal" dir="ltr" aria-label={C.numberLabel} placeholder={C.numberPlaceholder} maxLength={80} readOnly={pending} value={state.input} onChange={event => changeInput(event.target.value)} />}
          <div role="status" aria-live="polite" data-task-feedback="" data-result={state.feedback?.kind} className={cn("text-sm", !state.feedback && "sr-only", state.feedback?.kind === "correct" && "text-[var(--chart-positive)]", state.feedback?.kind === "error" && "text-destructive")}>
            {state.feedback && (state.feedback.math ? <MathText text={state.feedback.message} /> : state.feedback.message)}
          </div>
          {finished && !last && <Button type="button" data-finish="" onClick={finish}><Flag aria-hidden="true" /> {C.finish}</Button>}
          {missing > 0 && <div role="alert" className="space-y-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm">
            <p><Filled text={C.missingRounds} values={{ k: missing }} /></p>
            <Button type="button" size="sm" variant="outline" onClick={() => move(rounds.indexOf(unanswered[0]))}>{C.toFirstUnanswered}</Button>
          </div>}
        </div>
        <div className="border-t border-border px-4 sm:px-6">
          <div className="flex items-center justify-between gap-2 pt-2 sm:pt-3">
            <Button type="button" variant="outline" size="icon" data-prev-round="" aria-label={C.previous} title={C.previous} disabled={index === 0 || pending} onClick={() => move(index - 1)}><ArrowRight aria-hidden="true" /></Button>
            <Button type="submit" data-task-action="attempt" disabled={pending} className="grow sm:grow-0"><Check aria-hidden="true" />{C.checkAnswer}</Button>
            {last
              ? <Button type="button" variant="outline" size="icon" data-finish="" aria-label={C.finish} title={C.finish} disabled={pending} onClick={finish}><Flag aria-hidden="true" /></Button>
              : <Button type="button" variant="outline" size="icon" data-next-round="" aria-label={C.next} title={C.next} disabled={pending} onClick={() => move(index + 1)}><ArrowLeft aria-hidden="true" /></Button>}
          </div>
          <div className="flex flex-wrap justify-center gap-x-2 pb-1 sm:pb-2">
            <Button type="button" variant="ghost" data-task-action="hint" disabled={pending} onClick={() => void grade("hint")}><Lightbulb aria-hidden="true" /> {C.hint}</Button>
            <Button type="button" variant="ghost" data-task-action="solution" disabled={pending} onClick={() => void grade("solution")}><Eye aria-hidden="true" /> {C.showSolution}</Button>
          </div>
        </div>
      </form>
    </Card>
  </>;
}
