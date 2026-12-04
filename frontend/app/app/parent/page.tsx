import type { Metadata } from "next"
import { ArrowLeft, CalendarDays, MessageCircle } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { backendPage } from "@/lib/backend"
import { UpcomingLessons } from "@/lib/family-bookings"
import { Payments, SignOut, StudentInvitation, StudentSwitcher } from "@/lib/family-client"
import { familyBookings, familyPortal, familyQuery } from "@/lib/family-server"
import {
  BalanceFigures, ConnectGoogle, FamilyError, FamilyHeader, FamilyMain, FamilyNav,
  FamilyTitle, FormulaText, HomeworkBadge, LessonLog, Location, NextLessonCard,
  Progress, Section, boardHref, familyLink, familyPanel, muted,
} from "@/lib/family-ui"
import { TUTOR_PHONE } from "../../../../src/lib/contact"
import { formatDateHe } from "../../../../src/lib/family-format"
import { homeworkState } from "../../../../src/lib/family-homework"
import type { FamilyPortal, ParentBoard } from "../../../../src/lib/family-frontend"
import { formatAgorot } from "../../../../src/lib/plans"

export const metadata: Metadata = { title: "פורטל הורים", robots: { index: false, follow: false } }

const contactHref = `https://wa.me/${TUTOR_PHONE}`

function BookAndContact() {
  return <div className="flex flex-wrap gap-2">
    <a className={buttonVariants()} href="/booking"><CalendarDays aria-hidden="true" />קביעת שיעור</a>
    <a className={buttonVariants({ variant: "outline" })} href={contactHref} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" />למורה בוואטסאפ</a>
  </div>
}

function PageHeader({ board, view = "home" }: { board: ParentBoard; view?: "home" | "progress" | "payments" }) {
  return <FamilyHeader parent><StudentSwitcher selected={board.selected} students={board.students} view={view} /><SignOut /></FamilyHeader>
}

function FamilyOverview({ board, upcoming }: { board: ParentBoard; upcoming: Awaited<ReturnType<typeof familyBookings>> }) {
  const overview = board.overview
  if (!overview) return null
  return <>
    <FamilyTitle>{overview.children.some(child => child.name === overview.accountName) ? "התלמידים שלי" : overview.accountName}</FamilyTitle>
    <BookAndContact />
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {overview.children.map(child => <article key={child.code} className={familyPanel}>
        <a href={boardHref(child.code, "home", true)} className="group flex min-h-11 items-center gap-3 text-lg font-extrabold" aria-label={`לפורטל של ${child.name}`}>
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-xl">{child.emoji}</span>
          <span className="min-w-0 break-words">{child.name}</span><ArrowLeft className="ms-auto shrink-0 text-primary group-hover:-translate-x-0.5" size={18} aria-hidden="true" />
        </a>
        <p className={`mt-1 ${muted}`}>{[child.subject, child.level].filter(Boolean).join(" · ")}</p>
        <dl className="mt-4 space-y-2 border-t pt-3 text-sm">
          {child.nextLesson && <div className="grid gap-1 sm:flex sm:justify-between"><dt>השיעור הבא</dt><dd className="font-semibold">{formatDateHe(child.nextLesson.date)} · <bdi>{child.nextLesson.time}</bdi></dd></div>}
          <div className="flex justify-between gap-2"><dt>שיעורי בית פתוחים</dt><dd className="font-semibold">{child.openHomework}</dd></div>
          {child.dueAgorot > 0 && <div className="flex justify-between gap-2"><dt>לתשלום</dt><dd className="font-semibold"><bdi>{formatAgorot(child.dueAgorot)}</bdi></dd></div>}
          {child.dueAgorot <= 0 && child.upcomingAgorot > 0 && <div className="flex justify-between gap-2"><dt>מתוכנן</dt><dd className="font-semibold"><bdi>{formatAgorot(child.upcomingAgorot)}</bdi></dd></div>}
        </dl>
        <Location place={child.nextLesson?.place} />
      </article>)}
    </div>
    <UpcomingLessons initial={upcoming} childrenByStudent={board.students} />
    <details className={familyPanel}>
      <summary className="mb-3 min-h-11 cursor-pointer py-2 font-extrabold">תשלומי המשפחה</summary>
      <BalanceFigures balance={overview.family} />
    </details>
    <ConnectGoogle enabled={board.googleEnabled} linked={board.googleLinked} next="/app/parent" />
  </>
}

function ParentProgress({ portal }: { portal: FamilyPortal }) {
  const homework = [...(portal.homework ?? [])].reverse()
  return <>
    <Progress progress={portal.progress} audience="parent" />
    <LessonLog lessons={portal.lessons} />
    <Section title="שיעורי בית">
      {homework.length ? <ul className="divide-y">
        {homework.map((item, index) => <li key={item.id ?? index} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <p className="font-semibold"><FormulaText text={item.task} /></p>
            {item.skill && <p className={muted}>מתרגלים · {item.skill}</p>}
            {item.assigned && <p className={muted}>ניתן ב־{formatDateHe(item.assigned)}</p>}
          </div>
          <div><HomeworkBadge homework={item} /></div>
        </li>)}
      </ul> : <p className={muted}>אין שיעורי בית להצגה.</p>}
    </Section>
  </>
}

export default async function ParentPage({ searchParams }: PageProps<"/app/parent">) {
  const search = await searchParams
  const query = familyQuery(search)
  const board = await backendPage<ParentBoard>(`/api/frontend/parent?${query}`)
  const current = board.students.find(student => student.code === board.selected)
  const active = search.v === "progress" || search.v === "payments" ? search.v : "home"
  if (board.view === "overview") {
    const upcoming = await familyBookings()
    return <div className="flex min-h-dvh flex-col"><PageHeader board={board} /><FamilyMain><FamilyOverview board={board} upcoming={upcoming} /></FamilyMain></div>
  }
  if (!current) {
    return <div className="flex min-h-dvh flex-col"><PageHeader board={board} /><FamilyMain>
      <FamilyTitle>הדף האישי עדיין בהכנה</FamilyTitle>
      <p>אם כבר הזמנתם שיעור, ניצור איתכם קשר לאישור המועד. הדף ייפתח לאחר מכן.</p>
      <BookAndContact />
      <ConnectGoogle enabled={board.googleEnabled} linked={board.googleLinked} next="/app/parent" />
    </FamilyMain></div>
  }

  const [portal, upcoming] = await Promise.all([familyPortal(current.code, true), active === "home" ? familyBookings() : Promise.resolve(null)])
  const openHomework = (portal?.homework ?? []).filter(item => homeworkState(item) === "open").length
  const nextLessonWhatsApp = portal?.nextLesson?.date
    ? `${contactHref}?text=${encodeURIComponent(`היי, לגבי השיעור של ${portal.name} ב-${formatDateHe(portal.nextLesson.date)}`)}` : null
  return <div className="flex min-h-dvh flex-col">
    <PageHeader board={board} view={active} />
    <FamilyMain>
      <div className="student-header flex min-w-0 items-center gap-4">
        <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-2xl bg-primary/10 text-2xl">{current.emoji}</span>
        <div className="min-w-0">
          <FamilyTitle>{portal?.name ?? current.name}</FamilyTitle>
          <p className={`mt-1 ${muted}`}>{portal && [portal.subject, portal.level, portal.tutor && `מורה · ${portal.tutor}`].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {!portal ? <FamilyError href={boardHref(current.code, active, true)} /> : <>
        {active === "home" && <>
          <BookAndContact />
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <NextLessonCard lesson={portal.nextLesson}>
              {nextLessonWhatsApp && <a className={familyLink} href={nextLessonWhatsApp} target="_blank" rel="noopener noreferrer">שאלה, שינוי או ביטול</a>}
            </NextLessonCard>
            <StudentInvitation key={current.code} code={current.code} name={portal.name} googleEnabled={board.googleEnabled} />
          </div>
          <UpcomingLessons initial={upcoming} studentId={current.id} />
          {(openHomework > 0 || !!portal.balance?.dueAgorot) && <div className="grid gap-3 sm:grid-cols-2">
            {openHomework > 0 && <a href={boardHref(current.code, "progress", true)} className={`${familyPanel} flex justify-between gap-3 hover:bg-accent`}>שיעורי בית פתוחים<strong>{openHomework}</strong></a>}
            {!!portal.balance?.dueAgorot && <a href={boardHref(current.code, "payments", true)} className={`${familyPanel} flex justify-between gap-3 hover:bg-accent`}>לתשלום · כל המשפחה<strong><bdi>{formatAgorot(portal.balance.dueAgorot)}</bdi></strong></a>}
          </div>}
          {!portal.lessons?.some(lesson => !lesson.upcoming) && !portal.homework?.length && <div className={familyPanel}>
            <p className="font-bold">הכל מוכן, {portal.name} רשום/ה</p>
            <p className={muted}>סיכומים ושיעורי בית יופיעו אחרי השיעור הראשון.</p>
          </div>}
          <ConnectGoogle enabled={board.googleEnabled} linked={board.googleLinked} next={boardHref(current.code, "home", true)} />
        </>}
        {active === "progress" && <ParentProgress portal={portal} />}
        {active === "payments" && <Payments balance={portal.balance} charges={portal.charges} audience="parent" studentName={portal.name} />}
      </>}
    </FamilyMain>
    <FamilyNav code={current.code} active={active} parent />
  </div>
}
