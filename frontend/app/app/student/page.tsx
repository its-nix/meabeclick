import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft, BookOpen, CalendarDays, ChartNoAxesCombined, Gamepad2, Wallet } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { WhatsAppButton } from "@/components/ui/whatsapp-button"
import { backendPage } from "@/lib/backend"
import { UpcomingLessons } from "@/lib/family-bookings"
import { StudentChat } from "@/lib/family-chat"
import { Payments, SignOut, StudentHomework } from "@/lib/family-client"
import { familyBookings, familyPortal, familyQuery } from "@/lib/family-server"
import {
  ConnectGoogle, FamilyError, FamilyHeader, FamilyMain, FamilyNav, FamilyTitle, LessonLog,
  NextLessonCard, Progress, Section, boardHref, familyLink, familyPanel, familyViews, muted,
} from "@/lib/family-ui"
import { TUTOR_PHONE } from "../../../../src/lib/contact"
import { formatDateHe, progressWords } from "../../../../src/lib/family-format"
import type { FamilyPortal, StudentBoard } from "../../../../src/lib/family-frontend"
import { formatAgorot } from "../../../../src/lib/plans"

export const metadata: Metadata = { title: "הדף שלי", robots: { index: false, follow: false } }

function StudentHome({ board, portal, upcoming }: { board: StudentBoard; portal: FamilyPortal; upcoming: Awaited<ReturnType<typeof familyBookings>> }) {
  const canBook = board.canSeeParentView || board.isSelf
  const homeworkCount = (portal.homework ?? []).filter(item => !item.submitted && !item.graded).length
  const isDayOne = !(portal.lessons ?? []).some(lesson => !lesson.upcoming) && !portal.homework?.length
  const balance = portal.balance
  const planned = !!balance && !balance.dueAgorot && !!balance.upcomingAgorot
  return <>
    {canBook && <div role="group" aria-label="קביעת שיעור ויצירת קשר" className="flex items-center justify-between gap-3">
      <a className={buttonVariants()} href="/booking"><CalendarDays aria-hidden="true" />קביעת שיעור</a>
      <WhatsAppButton href={`https://wa.me/${portal.tutorPhone || TUTOR_PHONE}?text=${encodeURIComponent("היי, יש לי שאלה על השיעור")}`}
        label="למורה בוואטסאפ" iconOnly />
    </div>}
    {(!!homeworkCount || portal.nextLesson?.date) && <div className={`grid min-w-0 gap-4 ${homeworkCount && portal.nextLesson?.date ? "lg:grid-cols-[1.2fr_1fr] lg:gap-6" : ""}`}>
      {!!homeworkCount && <section className="flex min-w-0 flex-col items-start gap-4 rounded-2xl bg-primary p-5 text-primary-foreground sm:p-6">
        <BookOpen className="size-6" aria-hidden="true" />
        <div>
          <h2 className="text-2xl font-extrabold leading-tight sm:text-3xl">התרגול הבא שלך</h2>
          <p className="mt-1">{homeworkCount === 1 ? "משימה אחת מחכה לך" : `${homeworkCount} משימות מחכות לך`}</p>
        </div>
        <Link prefetch={false} className={`mt-auto ${buttonVariants({ variant: "secondary" })}`} href={boardHref(board.code, "hw")}>לשיעורי הבית <ArrowLeft aria-hidden="true" /></Link>
      </section>}
      <NextLessonCard lesson={portal.nextLesson} />
    </div>}
    {!homeworkCount && isDayOne && <div className={`${familyPanel} flex items-start gap-3`}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary"><BookOpen size={19} aria-hidden="true" /></span>
      <div>
        <h2 className="font-bold">הכל מוכן לשיעור הראשון</h2>
        <p className={muted}>אחרי השיעור יופיעו כאן הסיכום ומשחקי התרגול.</p>
      </div>
    </div>}
    <UpcomingLessons initial={upcoming} studentId={board.studentId} />
    {!!portal.progress?.total && (board.isSelf
      ? <a href={boardHref(board.code, "progress")} className={`${familyPanel} flex flex-wrap items-center gap-3 hover:border-primary/50`}>
        <ChartNoAxesCombined className="text-primary" aria-hidden="true" />{progressWords(portal.progress, "learner")}<ArrowLeft className="ms-auto shrink-0" aria-hidden="true" />
      </a> : <Progress progress={portal.progress} audience="learner" includeDetails={false} />)}
    {!board.isSelf && !!portal.lessons?.length && !isDayOne && <details className={familyPanel}>
      <summary className="min-h-11 cursor-pointer py-2 font-bold">שיעורים אחרונים ({portal.lessons.length})</summary>
      <ul className="divide-y">{portal.lessons.map((lesson, index) => <li className="py-3" key={index}>
        <p className="font-semibold">{lesson.topic}</p>
        <p className={muted}>{lesson.upcoming ? "לקראת השיעור · " : ""}{formatDateHe(lesson.date)}</p>
        {lesson.summary && <p>{lesson.summary}</p>}
      </li>)}</ul>
    </details>}
    {board.isSelf && balance && <a href={boardHref(board.code, "payments")} aria-label="התשלומים שלי: לפירוט" className={`${familyPanel} flex flex-wrap items-center gap-3 hover:border-primary/50`}>
      <Wallet className="text-primary" aria-hidden="true" />{planned ? "מתוכנן קדימה" : "לתשלום עכשיו"}
      <strong><bdi>{formatAgorot(planned ? balance.upcomingAgorot : balance.dueAgorot)}</bdi></strong><ArrowLeft className="ms-auto shrink-0" aria-hidden="true" />
    </a>}
    <ConnectGoogle enabled={board.googleEnabled} linked={board.googleLinked} next={boardHref(board.code)} />
  </>
}

export default async function StudentPage({ searchParams }: PageProps<"/app/student">) {
  const search = await searchParams
  const board = await backendPage<StudentBoard>(`/api/frontend/student?${familyQuery(search)}`)
  const active = familyViews(false, board.isSelf).find(view => view === search.v) ?? "home"
  const [portal, upcoming] = await Promise.all([familyPortal(board.code), active === "home" ? familyBookings() : Promise.resolve(null)])
  const title = {
    home: "היום שלי",
    hw: "שיעורי הבית שלי",
    games: "משחקי התרגול",
    progress: "ההתקדמות שלי",
    payments: "התשלומים שלי",
  }[active]
  return <div className="flex min-h-dvh flex-col">
    <FamilyHeader><SignOut /></FamilyHeader>
    <FamilyMain student>
      <FamilyTitle identity={active === "home" ? portal?.name : undefined}>{title}</FamilyTitle>
      {!portal ? <FamilyError href={boardHref(board.code, active)} /> : <div id="app" className="grid min-w-0 gap-4 sm:gap-6">
        {active === "home" && <StudentHome board={board} portal={portal} upcoming={upcoming} />}
        {active === "hw" && <StudentHomework key={board.code} initial={portal} student={board} />}
        {active === "progress" && <><Progress progress={portal.progress} audience="learner" /><LessonLog lessons={portal.lessons} /></>}
        {active === "payments" && <Payments balance={portal.balance} charges={portal.charges} audience="learner" />}
        {active === "games" && <Section title="המשחקים שלי">
          <p className={muted}>משחקי התרגול שהמורה אישרה זמינים בעמוד המשחקים.</p>
          <a href="/app/student/games" className={`mt-3 ${buttonVariants()}`}><Gamepad2 aria-hidden="true" />למשחקים שלי</a>
        </Section>}
        {board.canSeeParentView && !board.isSelf && <div className="flex flex-wrap gap-4">
          <a className={familyLink} href={boardHref(board.code, "home", true)}>חזרה ללוח ההורה</a>
          {active !== "home" && <a className={familyLink} href="/booking">הזמנת שיעור נוסף</a>}
        </div>}
      </div>}
    </FamilyMain>
    <FamilyNav code={board.code} active={active} isSelf={board.isSelf} />
    {board.assistantEnabled && <StudentChat key={board.code} code={board.code} phone={portal?.tutorPhone} subject={portal?.subject} initiallyOpen={search.v === "ask"} />}
  </div>
}
