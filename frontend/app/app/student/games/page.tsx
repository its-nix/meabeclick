import type { Metadata } from "next"
import { ArrowLeft, Gamepad2 } from "lucide-react"
import { backendPage } from "@/lib/backend"
import { ChatTab, StudentChat } from "@/lib/family-chat"
import { SignOut } from "@/lib/family-client"
import { familyPortal } from "@/lib/family-server"
import { FamilyHeader, FamilyMain, FamilyNav, FamilyTitle, PaymentsLink, familyPanel, muted } from "@/lib/family-ui"
import type { StudentGames } from "../../../../../src/lib/family-frontend"

export const metadata: Metadata = { title: "המשחקים שלי", robots: { index: false, follow: false } }

const gameKinds: Record<string, string> = { quiz: "חידון", region: "סימון על הגרף", axis: "ציר" }

export default async function GamesPage() {
  const data = await backendPage<StudentGames>("/api/frontend/games")
  const portal = await familyPortal(data.code)
  return <div className="flex min-h-dvh flex-col">
    <FamilyHeader compactBrand={data.isSelf && data.assistantEnabled}>{data.isSelf && data.assistantEnabled && <PaymentsLink code={data.code} />}<SignOut /></FamilyHeader>
    <FamilyMain student>
      <FamilyTitle>המשחקים שלי</FamilyTitle>
      {data.lessons.length ? <ul className="grid gap-4 sm:grid-cols-2 sm:gap-6">
        {data.lessons.flatMap(lesson => lesson.games.map(game => <li key={`${lesson.bookingId}-${game.id}`} className="min-w-0">
          <a className={`group grid h-full gap-3 ${familyPanel} hover:border-primary/50`} href={`/app/student/games/${lesson.bookingId}/${encodeURIComponent(game.id)}`}>
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary"><Gamepad2 size={20} aria-hidden="true" /></span>
              <h2 className="min-w-0 text-lg font-extrabold leading-snug [overflow-wrap:anywhere] group-hover:text-primary">{game.title}</h2>
              <ArrowLeft aria-hidden="true" className="ms-auto shrink-0 text-primary" size={18} />
            </div>
            <p className={muted}>{game.intro}</p>
            <p className="self-end border-t border-border pt-3 text-sm font-semibold">{gameKinds[game.kind] ?? "משחק תרגול"} · {game.rounds} סבבים</p>
          </a>
        </li>))}
      </ul> : <div className={familyPanel}><p>עוד אין משחקי תרגול. כשיהיו, הם יופיעו כאן.</p></div>}
    </FamilyMain>
    <FamilyNav code={data.code} active="games" isSelf={data.isSelf} extra={data.assistantEnabled && <ChatTab />} />
    {data.assistantEnabled && <StudentChat code={data.code} phone={portal?.tutorPhone} subject={portal?.subject} />}
  </div>
}
