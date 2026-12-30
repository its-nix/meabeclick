import { ArrowLeft, BookOpen, Gamepad2, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconBadge } from "@/components/icon-badge";
import { Card } from "@/components/ui/card";
import { MathText } from "@/components/math-text";
import type { PracticeEntry } from "@/lib/server/practice/list";
import { PRACTICE_COPY as C } from "./copy";
import { Filled } from "./filled";

const KINDS = {
  homework: { heading: C.homeworkHeading, link: C.homeworkLink, icon: BookOpen },
  game: { heading: C.gamesHeading, link: C.gameLink, icon: Gamepad2 },
  cards: { heading: C.cardsHeading, link: C.cardsLink, icon: Layers },
} as const;

function State({ entry: e }: { entry: PracticeEntry }) {
  if (e.kind === "cards") return <Filled text={C.cardsCount} values={{ n: e.cards ?? 0 }} />;
  if (e.kind === "game") return e.best?.passed ? <Filled text={C.gamePassed} values={{ correct: e.best.correct, total: e.best.total }} /> : <>{C.gameOpen}</>;
  return <>{e.status === "marked" ? C.homeworkMarked : e.status === "submitted" ? C.homeworkSubmitted : C.homeworkOpen}</>;
}

function Row({ entry }: { entry: PracticeEntry }) {
  const kind = KINDS[entry.kind];
  return (
    <li>
      <Card className="flex-row flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconBadge icon={kind.icon} />
          <div className="min-w-0">
            <p className="font-semibold"><MathText text={entry.title} /></p>
            <p className="text-sm text-muted-foreground"><State entry={entry} /></p>
          </div>
        </div>
        <Button asChild size="sm" variant={entry.best?.passed ? "outline" : "default"}>
          <a href={`/practice/${entry.kind}/${entry.assignmentId}`}>{kind.link}<ArrowLeft aria-hidden="true" /></a>
        </Button>
      </Card>
    </li>
  );
}

/** The student's homework, games and flashcards, newest first. Plan 6 mounts it in the practice tab. */
export function PracticeList({ entries }: { entries: PracticeEntry[] }) {
  if (entries.length === 0) return <p className="text-muted-foreground">{C.empty}</p>;
  return (
    <div className="space-y-6">
      {(["homework", "game", "cards"] as const).map(kind => {
        const list = entries.filter(e => e.kind === kind);
        return list.length > 0 && (
          <section key={kind} aria-labelledby={`practice-${kind}`} className="space-y-3">
            <h2 id={`practice-${kind}`} className="text-xl font-bold">{KINDS[kind].heading}</h2>
            <ul className="space-y-2">{list.map(e => <Row key={e.assignmentId} entry={e} />)}</ul>
          </section>
        );
      })}
    </div>
  );
}
