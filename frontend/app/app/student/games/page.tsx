import type { Metadata } from "next"
import { ArrowLeft, Gamepad2 } from "lucide-react"
import { backendPage } from "@/lib/backend"
import { StudentChat } from "@/lib/family-chat"
import { SignOut } from "@/lib/family-client"
import { familyPortal } from "@/lib/family-server"
import { FamilyHeader, FamilyMain, FamilyNav, FamilyTitle, boardHref, familyPanel, muted } from "@/lib/family-ui"
import type { StudentGames } from "../../../../../src/lib/family-frontend"

export const metadata: Metadata = { title: "המשחקים שלי", robots: { index: false, follow: false } }

const gameKinds: Record<string, string> = { quiz: "חידון", region: "סימון על הגרף", axis: "ציר" }

export default async function GamesPage() {
  const data = await backendPage<StudentGames>("/api/frontend/games")
  const portal = await familyPortal(data.code)
  return <div className="flex min-h-dvh flex-col">
    <FamilyHeader><SignOut /></FamilyHeader>
    <FamilyMain student>
      <FamilyTitle>המשחקים שלי</FamilyTitle>
      {data.lessons.length ? <ul className="grid gap-4 sm:grid-cols-2">
        {data.lessons.flatMap(lesson => lesson.games.map(game => <li key={`${lesson.bookingId}-${game.id}`} className={`${familyPanel} hover:bg-accent`}>
          <a className="grid min-h-11 gap-2" href={`/app/student/games/${lesson.bookingId}/${encodeURIComponent(game.id)}`}>
            <div className="flex items-center gap-3">
              <Gamepad2 aria-hidden="true" className="shrink-0 text-primary" />
              <h2 className="min-w-0 break-words text-lg font-extrabold">{game.title}</h2>
              <ArrowLeft aria-hidden="true" className="ms-auto shrink-0 text-primary" size={18} />
            </div>
            <p className={muted}>{game.intro}</p>
            <p className="text-sm font-semibold">{gameKinds[game.kind] ?? "משחק תרגול"} · {game.rounds} סבבים</p>
          </a>
        </li>))}
      </ul> : <div className={familyPanel}><p>עדיין אין משחקים לתרגול. משחקים שאושרו יופיעו כאן.</p></div>}
      <a href={boardHref(data.code)} className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary">חזרה לדף שלי</a>
    </FamilyMain>
    <FamilyNav code={data.code} active="games" isSelf={data.isSelf} />
    <StudentChat code={data.code} phone={portal?.tutorPhone} subject={portal?.subject} />
  </div>
}
