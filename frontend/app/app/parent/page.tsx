import type { Metadata } from "next"
import { ArrowLeft, BookOpen, CalendarDays, Wallet } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { WhatsAppButton } from "@/components/ui/whatsapp-button"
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

export const metadata: Metadata = { title: "דף ההורים", robots: { index: false, follow: false } }

const contactHref = `https://wa.me/${TUTOR_PHONE}`

function BookAndContact() {
  return <div className="flex flex-wrap gap-2">
    <a className={buttonVariants()} href="/booking"><CalendarDays aria-hidden="true" />קביעת שיעור</a>
    <WhatsAppButton href={contactHref} label="למורה בוואטסאפ" iconOnly />
  </div>
}

function PageHeader({ board, view = "home" }: { board: ParentBoard; view?: "home" | "progress" | "payments" }) {
  return <FamilyHeader parent compactBrand={board.students.length > 1 && !!board.selected}><StudentSwitcher selected={board.selected} students={board.students} view={view} /><SignOut /></FamilyHeader>
}

function FamilyOverview({ board, upcoming }: { board: ParentBoard; upcoming: Awaited<ReturnType<typeof familyBookings>> }) {
  const overview = board.overview
  if (!overview) return null
  return <>
    <FamilyTitle actions={<BookAndContact />}>{overview.children.some(child => child.name === overview.accountName) ? "התלמידים שלי" : overview.accountName}</FamilyTitle>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:gap-6">
      {overview.children.map(child => <article key={child.code} className={familyPanel}>
        <a href={boardHref(child.code, "home", true)} className="group flex min-h-12 items-center gap-3" aria-label={`פתיחת הדף של ${child.name}`}>
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary text-xl">{child.emoji}</span>
          <div className="min-w-0">
            <h2 className="text-xl font-extrabold leading-tight [overflow-wrap:anywhere] group-hover:text-primary">{child.name}</h2>
            <p className={muted}>{[child.subject, child.level].filter(Boolean).join(" · ")}</p>
          </div>
          <ArrowLeft className="ms-auto shrink-0 text-primary" size={18} aria-hidden="true" />
        </a>
        <dl className="mt-4 divide-y divide-border border-t border-border text-sm">
          {child.nextLesson && <div className="grid gap-y-1 py-2 min-[360px]:flex min-[360px]:justify-between min-[360px]:gap-x-3"><dt>השיעור הבא</dt><dd className="font-semibold">{formatDateHe(child.nextLesson.date)} · <bdi>{child.nextLesson.time}</bdi></dd></div>}
          <div className="flex justify-between gap-2 py-2"><dt>שיעורי בית פתוחים</dt><dd className="font-semibold tabular-nums">{child.openHomework}</dd></div>
          {child.dueAgorot > 0 && <div className="flex justify-between gap-2 py-2"><dt>לתשלום</dt><dd className="font-semibold"><bdi>{formatAgorot(child.dueAgorot)}</bdi></dd></div>}
          {child.dueAgorot <= 0 && child.upcomingAgorot > 0 && <div className="flex justify-between gap-2 py-2"><dt>לשיעורים הבאים</dt><dd className="font-semibold"><bdi>{formatAgorot(child.upcomingAgorot)}</bdi></dd></div>}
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
      </ul> : <p className={muted}>עוד אין שיעורי בית. כשיהיו, הם יופיעו כאן.</p>}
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
      <FamilyTitle description="אם כבר הזמנתם שיעור, נאשר איתכם את המועד, ואז הדף ייפתח." actions={<BookAndContact />}>הדף האישי עדיין בהכנה</FamilyTitle>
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
      <FamilyTitle
        description={portal && [portal.subject, portal.level, portal.tutor && `עם ${portal.tutor}`].filter(Boolean).join(" · ")}
        actions={active === "home" && portal && <BookAndContact />}>
        <span className="student-header flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary text-2xl sm:size-14">{current.emoji}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{portal?.name ?? current.name}</span>
        </span>
      </FamilyTitle>
      {!portal ? <FamilyError href={boardHref(current.code, active, true)} /> : <>
        {active === "home" && <>
          <NextLessonCard lesson={portal.nextLesson}>
            {nextLessonWhatsApp && <a className={familyLink} href={nextLessonWhatsApp} target="_blank" rel="noopener noreferrer">שאלה, שינוי או ביטול</a>}
          </NextLessonCard>
          {(openHomework > 0 || !!portal.balance?.dueAgorot) && <div className="grid gap-3 sm:grid-cols-2">
            {openHomework > 0 && <a href={boardHref(current.code, "progress", true)} className={`${familyPanel} flex items-center gap-3 rounded-full! px-6! hover:border-primary/50`}><BookOpen size={19} className="shrink-0 text-primary" aria-hidden="true" />שיעורי בית פתוחים<strong className="ms-auto text-xl tabular-nums">{openHomework}</strong></a>}
            {!!portal.balance?.dueAgorot && <a href={boardHref(current.code, "payments", true)} className={`${familyPanel} flex items-center gap-3 rounded-full! px-6! hover:border-primary/50`}><Wallet size={19} className="shrink-0 text-primary" aria-hidden="true" />לתשלום · כל המשפחה<strong className="ms-auto text-xl"><bdi>{formatAgorot(portal.balance.dueAgorot)}</bdi></strong></a>}
          </div>}
          <UpcomingLessons initial={upcoming} studentId={current.id} />
          {!portal.lessons?.some(lesson => !lesson.upcoming) && !portal.homework?.length && <p className="px-1 text-sm leading-6">
            <strong>הכל מוכן לשיעור הראשון של {portal.name}</strong><br />
            <span className={muted}>סיכום השיעור ושיעורי הבית יופיעו כאן אחרי השיעור הראשון.</span>
          </p>}
          <StudentInvitation key={current.code} code={current.code} name={portal.name} googleEnabled={board.googleEnabled} />
          <ConnectGoogle enabled={board.googleEnabled} linked={board.googleLinked} next={boardHref(current.code, "home", true)} />
        </>}
        {active === "progress" && <ParentProgress portal={portal} />}
        {active === "payments" && <Payments balance={portal.balance} charges={portal.charges} audience="parent" studentName={portal.name} />}
      </>}
    </FamilyMain>
    <FamilyNav code={current.code} active={active} parent />
  </div>
}
