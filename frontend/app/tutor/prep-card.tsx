import { Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { LessonState } from "@/lib/server/agent/events";
import type { PrepCard as PrepCardData } from "@/lib/server/prep/lessons";
import { authLink } from "../(auth)/auth-card";
import { CancelLesson } from "./cancel-lesson";
import { TUTOR_PAGES_COPY as P } from "./pages-copy";

const STATE_LINE: Record<LessonState, string> = { ready: P.lessonReady, preparing: P.lessonPreparing, late: P.lessonLate, failed: P.lessonFailed };

/** One upcoming lesson: whether the agent has prepared it in T3 Code, and the family's files. */
export function PrepCard({ card, when, plan, state, claimed = false }: { card: PrepCardData; when: string; plan: string; state: LessonState; claimed?: boolean }) {
  return (
    <Card className="gap-4 py-5">
      <CardHeader className="gap-1">
        <p className="font-semibold">
          <bdi>{card.studentName}</bdi> · {when}
          {claimed && <span className="ms-2 inline-block rounded-full border border-border bg-secondary px-2 text-xs font-bold">{P.claimLabel}</span>}
        </p>
        <p className="text-sm text-muted-foreground">{plan}{card.topic ? <> · <bdi>{card.topic}</bdi></> : null}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <p className={state === "failed" ? "font-semibold text-destructive" : "font-semibold"}>{STATE_LINE[state]}</p>
          {state === "failed" && (
            <form method="post" action={`/tutor/bookings/${card.bookingId}/prepare`}>
              <Button size="sm" type="submit">{P.lessonRetry}</Button>
            </form>
          )}
        </div>
        <div>
          <p className="flex items-center gap-2 font-semibold"><Paperclip size={17} aria-hidden="true" className="text-primary" />קבצים מהמשפחה</p>
          {card.files.length === 0
            ? <p className="text-sm text-muted-foreground">המשפחה לא צירפה קבצים.</p>
            : (
              <ul className="space-y-1">
                {card.files.map(f => (
                  <li key={f.id}><a className={authLink} href={`/files/${f.id}`} target="_blank" rel="noopener"><bdi>{f.name}</bdi></a></li>
                ))}
              </ul>
            )}
          {card.files.length > 1 && <a className={authLink} href={`/tutor/bookings/${card.bookingId}/files`}>הורדת כל הקבצים</a>}
        </div>
        <CancelLesson bookingId={card.bookingId} back="/tutor" />
      </CardContent>
    </Card>
  );
}
