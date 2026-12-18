import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { GamesLibraryData } from "../../../../../src/lib/frontend-tutor-contract";
import { StaffPageHeading, staffContent, staffPanel } from "../../dashboard/staff-ui";
import { GamesList } from "./games-list";

export const metadata: Metadata = { title: "כל המשחקים", robots: { index: false, follow: false } };

const lessonDate = new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jerusalem" });

export default async function GamesPage() {
  const { drive, folderUrl, quizzes, lessons } = await backendPage<GamesLibraryData>("/api/frontend/games-library");
  return <>
    <TutorHeader section="library" />
    <main className={staffContent} id="workspace-content">
      <a className="inline-flex min-h-11 items-center justify-self-start font-semibold text-primary underline underline-offset-4" href="/app/library">חזרה למרחב ההוראה</a>
      <StaffPageHeading title="כל המשחקים" description="השאלונים שלפני השיעור ומשחקי התרגול שאחריו, במקום אחד."
        actions={folderUrl && <Button asChild variant="outline"><a href={folderUrl} target="_blank" rel="noopener noreferrer">התיקייה ב־Drive <ExternalLink aria-hidden="true" /></a></Button>} />
      {drive === "unavailable" && <p className={staffPanel} role="status">לא הצלחנו לקרוא עכשיו מ־Drive. מוצגות הגרסאות האחרונות שנקראו, ואפשר יהיה לאשר שינויים כשהחיבור יחזור.</p>}
      <GamesList quizzes={quizzes} canApprove={drive === "ok"}
        lessons={lessons.map(lesson => ({ ...lesson, date: lessonDate.format(new Date(lesson.start)) }))} />
    </main>
  </>;
}
