"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { GameFileStatus, GamesLibraryData, LessonGames } from "../../../../../src/lib/frontend-tutor-contract";
import { staffPanel } from "../../dashboard/staff-ui";

type Lesson = LessonGames & { date: string };

const STATUS: Record<GameFileStatus, { label: string; tone: "good" | "wait" | "bad" | "quiet" }> = {
  live: { label: "זמין לתלמיד/ה", tone: "good" },
  updating: { label: "השינוי אושר ובדרך לתלמיד/ה", tone: "good" },
  waiting: { label: "מחכה לאישור השיעור", tone: "wait" },
  changed: { label: "יש שינוי שמחכה לאישור", tone: "wait" },
  broken: { label: "צריך לתקן את הקובץ", tone: "bad" },
  missing: { label: "הקובץ לא נמצא", tone: "bad" },
  unread: { label: "עוד לא נקרא מ־Drive", tone: "quiet" },
  replaced: { label: "הוחלף במשחק חדש יותר", tone: "quiet" },
};
const DOT = { good: "bg-primary", wait: "bg-amber-500", bad: "bg-destructive", quiet: "bg-muted-foreground" };

function Status({ label, tone }: { label: string; tone: keyof typeof DOT }) {
  return <span className="inline-flex items-center gap-2 text-sm font-semibold">
    <span className={cn("size-2 shrink-0 rounded-full", DOT[tone])} aria-hidden="true" />{label}
  </span>;
}

const openLink = "inline-flex min-h-11 shrink-0 items-center font-semibold text-primary underline underline-offset-4";

function ApproveEdit({ lesson }: { lesson: Lesson }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function approve() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/game-versions/${lesson.bookingId}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileId: lesson.fileId, sha256: lesson.sha256 }),
      });
      if (response.status === 409) {
        setError("הקובץ השתנה שוב ב־Drive. זאת הגרסה העדכנית, כדאי לפתוח אותה לפני האישור.");
        router.refresh();
      } else if (!response.ok) setError("לא הצלחנו לאשר את השינוי. אפשר לנסות שוב.");
      else router.refresh();
    } catch {
      setError("לא הצלחנו לאשר את השינוי. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border border-border bg-muted p-3">
    <p className="min-w-0 flex-1 basis-64 text-sm">{lesson.studentHasGame
      ? "הקובץ ב־Drive השתנה. עד האישור התלמיד/ה משחק/ת בגרסה הקודמת."
      : "הקובץ ב־Drive השתנה. אחרי האישור, הגרסה הזאת תישלח כשהשיעור יאושר."}</p>
    <Button type="button" disabled={busy} onClick={() => void approve()}>{busy ? "מאשרים…" : "אישור השינוי"}</Button>
    {error && <p role="alert" className="basis-full text-sm text-destructive">{error}</p>}
  </div>;
}

function LessonCard({ lesson, canApprove }: { lesson: Lesson; canApprove: boolean }) {
  return <li className={staffPanel} data-game-status={lesson.status}>
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h3 className="text-lg font-bold wrap-anywhere">{lesson.topic}</h3>
        <p className="text-sm text-muted-foreground"><bdi>{lesson.student}</bdi> · שיעור <bdi>{lesson.date}</bdi></p>
      </div>
      <Status {...STATUS[lesson.status]} />
    </div>
    <ul className="mt-3 divide-y divide-border border-t border-border">
      {lesson.games.map(game => <li className="flex flex-wrap items-center justify-between gap-x-4 py-1" key={game.id}>
        <p className="min-w-0 wrap-anywhere"><span className="font-semibold">{game.title}</span> <span className="text-sm text-muted-foreground">· <bdi>{game.rounds}</bdi> סבבים</span></p>
        {game.href && <a className={openLink} href={game.href} target="_blank" rel="noopener noreferrer" aria-label={`פתיחת המשחק ${game.title}`}>פתיחת המשחק</a>}
      </li>)}
    </ul>
    {lesson.problem && <p className="mt-2 text-sm wrap-anywhere text-destructive">{lesson.problem}{lesson.studentHasGame && " בינתיים התלמיד/ה ממשיכ/ה לשחק בגרסה הקודמת."}</p>}
    {lesson.status === "changed" && canApprove && <ApproveEdit lesson={lesson} />}
    {lesson.driveUrl && lesson.status !== "missing" && <a className={cn(openLink, "mt-1 gap-1 text-sm")} href={lesson.driveUrl} target="_blank" rel="noopener noreferrer">קובץ המשחק ב־Drive <ExternalLink className="size-4" aria-hidden="true" /></a>}
  </li>;
}

export function GamesList({ quizzes, lessons, canApprove }: { quizzes: GamesLibraryData["quizzes"]; lessons: Lesson[]; canApprove: boolean }) {
  const [topic, setTopic] = useState("");
  const general = (quiz: GamesLibraryData["quizzes"][number]) => quiz.id === "generic";
  const topics = [...new Set([...quizzes.filter(quiz => !general(quiz)).map(quiz => quiz.title), ...lessons.map(lesson => lesson.topic)])];
  // The topic may be gone after a refresh; then everything is shown again.
  const chosen = topics.includes(topic) ? topic : "";
  const shownLessons = lessons.filter(lesson => !chosen || lesson.topic === chosen);
  return <>
    {topics.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label="סינון לפי נושא">
      {["", ...topics].map(name => <button key={name} type="button" aria-pressed={chosen === name} onClick={() => setTopic(name)}
        className="min-h-11 max-w-full truncate rounded-full border border-border bg-card px-4 font-semibold hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
        {name || "כל הנושאים"}
      </button>)}
    </div>}
    <section className="grid gap-3" aria-labelledby="before-lesson">
      <header>
        <h2 className="text-xl font-bold" id="before-lesson">לפני השיעור</h2>
        <p className="text-sm text-muted-foreground">משחק קצר שמראה מה התלמיד/ה כבר יודע/ת. מאשרים פעם אחת, וכל התלמידים משתמשים בו.</p>
      </header>
      <ul className="grid gap-3">
        {quizzes.filter(quiz => !chosen || general(quiz) || quiz.title === chosen).map(quiz => <li className={cn(staffPanel, "flex flex-wrap items-center justify-between gap-x-4 gap-y-1")} key={`${quiz.id}/${quiz.version}`}>
          <div className="min-w-0 flex-1 basis-64">
            <h3 className="text-lg font-bold wrap-anywhere">{quiz.title}</h3>
            <p className="text-sm text-muted-foreground">
              {quiz.questions !== null && <><bdi>{quiz.questions}</bdi> שאלות במאגר · </>}
              {general(quiz) ? "לכל נושא שאין לו משחק משלו" : quiz.grades.join(", ")}
            </p>
            {quiz.problem && <p className="text-sm wrap-anywhere text-destructive">השאלון לא זמין כרגע.</p>}
          </div>
          <Status {...(quiz.problem ? { label: "צריך לתקן את הקובץ", tone: "bad" as const } : quiz.state === "approved" ? { label: "מאושר", tone: "good" as const } : { label: "מחכה לאישור", tone: "wait" as const })} />
          <a className={openLink} href={quiz.href} aria-label={`צפייה בשאלות: ${quiz.title}`}>צפייה בשאלות</a>
        </li>)}
      </ul>
    </section>
    <section className="grid gap-3" aria-labelledby="after-lesson">
      <header>
        <h2 className="text-xl font-bold" id="after-lesson">תרגול אחרי השיעור</h2>
        <p className="text-sm text-muted-foreground">משחקים שהוכנו לשיעור מסוים, לתרגול בבית. עורכים את הקובץ ב־Drive, ומאשרים כאן את השינוי.</p>
      </header>
      {shownLessons.length
        ? <ul className="grid gap-3">{shownLessons.map(lesson => <LessonCard key={`${lesson.bookingId}/${lesson.fileId ?? lesson.status}`} lesson={lesson} canApprove={canApprove} />)}</ul>
        : <p className={staffPanel}>{chosen ? "עוד אין משחקי תרגול בנושא הזה." : "עוד אין משחקי תרגול. הם יופיעו כאן אחרי שיוכן שיעור."}</p>}
    </section>
  </>;
}
