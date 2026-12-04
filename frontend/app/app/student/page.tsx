import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft, BookOpen, CalendarDays, ChartNoAxesCombined, Gamepad2, MessageCircle, Wallet } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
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
  const nextLesson = <NextLessonCard lesson={portal.nextLesson} />
  const balance = portal.balance
  const planned = !!balance && !balance.dueAgorot && !!balance.upcomingAgorot
  return <>
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {!!homeworkCount && <section className="min-w-0 rounded-3xl bg-primary p-5 text-primary-foreground sm:p-7">
        <BookOpen className="mb-3 size-6" aria-hidden="true" />
        <h2 className="text-2xl font-extrabold">התרגול הבא שלך</h2>
        <p className="mt-1">{homeworkCount === 1 ? "משימה אחת מחכה לך" : `${homeworkCount} משימות מחכות לך`}</p>
        <Link prefetch={false} className={`mt-4 ${buttonVariants({ variant: "secondary" })}`} href={boardHref(board.code, "hw")}>לשיעורי הבית <ArrowLeft aria-hidden="true" /></Link>
      </section>}
      {nextLesson}
    </div>
    {!homeworkCount && isDayOne && <div className={familyPanel}>
      <h2 className="font-bold">הכל מוכן לשיעור הראשון</h2>
      <p className={muted}>אחרי השיעור יופיעו כאן הסיכום ומשחקי התרגול.</p>
    </div>}
    {canBook && <div className="flex flex-wrap gap-2">
      <a className={buttonVariants()} href="/booking"><CalendarDays aria-hidden="true" />קביעת שיעור</a>
      <a className={buttonVariants({ variant: "outline" })} target="_blank" rel="noopener noreferrer"
        href={`https://wa.me/${portal.tutorPhone || TUTOR_PHONE}?text=${encodeURIComponent("היי, יש לי שאלה על השיעור")}`}><MessageCircle aria-hidden="true" />למורה בוואטסאפ</a>
    </div>}
    <UpcomingLessons initial={upcoming} studentId={board.studentId} />
    {!!portal.progress?.total && (board.isSelf
      ? <a href={boardHref(board.code, "progress")} className={`${familyPanel} flex flex-wrap items-center gap-3 hover:bg-accent`}>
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
    {board.isSelf && balance && <a href={boardHref(board.code, "payments")} aria-label="התשלומים שלי: לפירוט" className={`${familyPanel} flex flex-wrap items-center gap-3 hover:bg-accent`}>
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
      <div className="min-w-0">
        {active === "home" && portal && <p className="mb-1 truncate text-sm font-bold text-primary">{portal.name}</p>}
        <FamilyTitle>{title}</FamilyTitle>
      </div>
      {!portal ? <FamilyError href={boardHref(board.code, active)} /> : <div id="app" className="grid min-w-0 gap-5 sm:gap-7">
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
    <StudentChat key={board.code} code={board.code} phone={portal?.tutorPhone} subject={portal?.subject} initiallyOpen={search.v === "ask"} />
  </div>
}
