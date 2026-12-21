import { ArrowLeft, BookOpen, Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconBadge } from "@/components/icon-badge";
import { Card } from "@/components/ui/card";
import { MathText } from "@/components/math-text";
import type { PracticeEntry } from "@/lib/server/practice/list";
import { PRACTICE_COPY as C } from "./copy";
import { Filled } from "./filled";

function State({ entry: e }: { entry: PracticeEntry }) {
  if (e.kind === "game") return e.best?.passed ? <Filled text={C.gamePassed} values={{ correct: e.best.correct, total: e.best.total }} /> : <>{C.gameOpen}</>;
  return <>{e.status === "marked" ? C.homeworkMarked : e.status === "submitted" ? C.homeworkSubmitted : C.homeworkOpen}</>;
}

function Row({ entry }: { entry: PracticeEntry }) {
  const game = entry.kind === "game";
  return (
    <li>
      <Card className="flex-row flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconBadge icon={game ? Gamepad2 : BookOpen} />
          <div className="min-w-0">
            <p className="font-semibold"><MathText text={entry.title} /></p>
            <p className="text-sm text-muted-foreground"><State entry={entry} /></p>
          </div>
        </div>
        <Button asChild size="sm" variant={game && entry.best?.passed ? "outline" : "default"}>
          <a href={`/practice/${game ? "game" : "homework"}/${entry.assignmentId}`}>{game ? C.gameLink : C.homeworkLink}<ArrowLeft aria-hidden="true" /></a>
        </Button>
      </Card>
    </li>
  );
}

/** The student's games and homework, newest first. Plan 6 mounts it in the practice tab. */
export function PracticeList({ entries }: { entries: PracticeEntry[] }) {
  if (entries.length === 0) return <p className="text-muted-foreground">{C.empty}</p>;
  const homework = entries.filter(e => e.kind === "homework"), games = entries.filter(e => e.kind === "game");
  return (
    <div className="space-y-6">
      {homework.length > 0 && (
        <section aria-labelledby="practice-homework" className="space-y-3">
          <h2 id="practice-homework" className="text-xl font-bold">{C.homeworkHeading}</h2>
          <ul className="space-y-2">{homework.map(e => <Row key={e.assignmentId} entry={e} />)}</ul>
        </section>
      )}
      {games.length > 0 && (
        <section aria-labelledby="practice-games" className="space-y-3">
          <h2 id="practice-games" className="text-xl font-bold">{C.gamesHeading}</h2>
          <ul className="space-y-2">{games.map(e => <Row key={e.assignmentId} entry={e} />)}</ul>
        </section>
      )}
    </div>
  );
}
