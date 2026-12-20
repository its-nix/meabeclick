import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { MathText } from "@/components/math-text";
import { loadGame } from "@/lib/server/library/store";
import { getAssignment } from "@/lib/server/practice/assignments";
import { practicePageDeps } from "@/lib/server/practice/default-deps";
import { PASS_RATIO, publicRounds } from "@/lib/server/practice/play";
import { currentSession } from "@/lib/server/session";
import { PRACTICE_COPY as C } from "../../copy";
import { GamePlayer } from "./game-player";

export const metadata: Metadata = { title: C.gamesHeading, robots: { index: false, follow: false } };

export default async function GamePage({ params }: { params: Promise<{ assignment: string }> }) {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  if (session.studentId === null) redirect("/signin/pick");
  const raw = (await params).assignment;
  const deps = practicePageDeps();
  const assignment = /^[1-9]\d{0,9}$/.test(raw) ? getAssignment(deps.db, Number(raw)) : null;
  if (!assignment || assignment.kind !== "game" || assignment.studentId !== session.studentId) notFound();
  const game = await loadGame({ db: deps.db, drive: deps.drive(), master: deps.master, now: deps.now() }, assignment.versionId);

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pt-3 pb-8 sm:px-6 sm:pt-10">
      <a className="text-sm font-semibold text-primary underline-offset-4 hover:underline" href="/student/practice">{C.backLink}</a>
      {game === null ? <p className="mt-4">{C.gameUnavailable}</p> : <>
        <header className="mt-2 mb-3 sm:mb-6">
          <h1 className="text-3xl leading-tight font-extrabold sm:text-4xl"><MathText text={game.content.title} /></h1>
          <p className="mt-1 text-sm text-muted-foreground sm:text-base"><MathText text={game.content.intro} /></p>
        </header>
        <GamePlayer assignmentId={assignment.id} rounds={publicRounds(game.content)}
          needed={Math.ceil(PASS_RATIO * game.content.rounds.length)} />
      </>}
    </main>
  );
}
