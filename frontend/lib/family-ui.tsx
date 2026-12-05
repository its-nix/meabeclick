import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowUpLeft, BookOpen, CalendarDays, ChartNoAxesCombined, Gamepad2, House, Wallet } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { BRAND_LOGO_SRC } from "../../src/lib/brand"
import { formatDateHe, progressWords, type Audience, type Balance } from "../../src/lib/family-format"
import { homeworkState, HOMEWORK_STATE_LABEL } from "../../src/lib/family-homework"
import type { FamilyHomework } from "../../src/lib/family-homework"
import type { FamilyLesson } from "../../src/lib/family-lesson"
import type { FamilyGoogleStatus, NextLesson } from "../../src/lib/family-frontend"
import { GRADE_LABEL } from "../../src/lib/homework-grade"
import type { LessonPlace } from "../../src/lib/lesson-mode"
import { mathText } from "../../src/lib/learning/math"
import { formatAgorot } from "../../src/lib/plans"
import type { ProgressFacts } from "../../src/lib/progress-facts"

export const familyPanel = "min-w-0 rounded-3xl border border-border bg-card p-5 text-card-foreground sm:p-6"
export const muted = "text-sm leading-6 text-muted-foreground"
export const familyLink = "inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline"

export function FamilyHeader({ parent = false, children }: { parent?: boolean; children: ReactNode }) {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-8">
        <a href={parent ? "/app/parent" : "/app/student"} className="inline-flex min-h-11 items-center gap-2.5 font-extrabold">
          <img src={BRAND_LOGO_SRC} alt="" width={40} height={30} className="shrink-0" />
          <span>מאה בקליק</span>
          {parent && <span className="hidden border-s ps-3 text-sm font-medium text-muted-foreground sm:inline">פורטל הורים</span>}
        </a>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {children}
        </div>
      </div>
    </header>
  )
}

const navigation = {
  home: { label: "בית", icon: House },
  hw: { label: "שיעורי בית", icon: BookOpen },
  games: { label: "משחקים", icon: Gamepad2 },
  progress: { label: "התקדמות", icon: ChartNoAxesCombined },
  payments: { label: "תשלומים", icon: Wallet },
}

export type FamilyView = keyof typeof navigation

export function familyViews(parent: boolean, isSelf: boolean): FamilyView[] {
  if (parent) return ["home", "progress", "payments"]
  return isSelf ? ["home", "hw", "games", "progress", "payments"] : ["home", "hw", "games"]
}

export function boardHref(code: string, view: FamilyView = "home", parent = false) {
  if (view === "games") return "/app/student/games"
  const search = new URLSearchParams({ s: code })
  if (view !== "home") search.set("v", view)
  return `/app/${parent ? "parent" : "student"}?${search}`
}

export function FamilyNav({ code, active, parent = false, isSelf = false }: { code: string; active: FamilyView; parent?: boolean; isSelf?: boolean }) {
  return (
    <nav aria-label="ניווט ראשי" className="sticky bottom-0 z-20 border-t border-border bg-background/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <div className="mx-auto grid max-w-xl auto-cols-fr grid-flow-col gap-1">
        {familyViews(parent, isSelf).map(id => {
          const { icon: Icon, label } = navigation[id]
          return <Link key={id} prefetch={false} href={boardHref(code, id, parent)} aria-current={id === active ? "page" : undefined}
            className="my-2 flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-xs font-bold text-muted-foreground hover:bg-accent aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary sm:flex-row sm:text-sm">
            <Icon size={19} aria-hidden="true" />{label}
          </Link>
        })}
      </div>
    </nav>
  )
}

export function FamilyMain({ children, student = false }: { children: ReactNode; student?: boolean }) {
  return <main id={student ? "student-content" : "parent-content"} className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-5 px-4 py-6 sm:gap-7 sm:px-8 sm:py-10">{children}</main>
}

export function FamilyTitle({ children }: { children: ReactNode }) {
  return <h1 className="min-w-0 text-3xl font-extrabold leading-tight [overflow-wrap:anywhere] sm:text-4xl">{children}</h1>
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className={familyPanel}><h2 className="mb-4 text-xl font-extrabold">{title}</h2>{children}</section>
}

export function ConnectGoogle({ enabled, linked, next }: { enabled: FamilyGoogleStatus["googleEnabled"]; linked: boolean; next: string }) {
  if (!enabled || linked) return null
  return (
    <aside className={familyPanel} aria-label="כניסה קלה בפעם הבאה">
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-bold">חיבור חשבון Google <ArrowUpLeft size={17} aria-hidden="true" /></summary>
        <p className={muted}>חיבור חד־פעמי לדף הקיים. בלי לבקש קישור חדש.</p>
        <form className="mt-3" method="POST" action="/auth/google/start">
          <input type="hidden" name="intent" value="link" />
          <input type="hidden" name="next" value={next} />
          <button type="submit" className={buttonVariants({ variant: "outline" })}>חיבור חשבון Google</button>
        </form>
      </details>
    </aside>
  )
}

export function Location({ place }: { place?: LessonPlace }) {
  if (!place?.mode) return null
  return <div className="flex flex-wrap items-center gap-x-4">
    <span>{place.label}{place.mode === "in_person" && place.where ? ` · ${place.where}` : ""}</span>
    {place.href && <a className={familyLink} href={place.href} target="_blank" rel="noopener noreferrer">{place.mode === "online" ? "הצטרפות לשיעור" : "ניווט למשרד"}</a>}
  </div>
}

export function NextLessonCard({ lesson, children }: { lesson?: NextLesson | null; children?: ReactNode }) {
  if (!lesson?.date) return null
  return <section className={`${familyPanel} flex gap-4`}>
    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><CalendarDays size={21} aria-hidden="true" /></span>
    <div className="min-w-0">
      <h2 className="font-extrabold">השיעור הבא</h2>
      <p className="mt-1 text-xl font-bold">{formatDateHe(lesson.date)}</p>
      <p className={muted}>{lesson.time && <>בשעה <bdi>{lesson.time}</bdi></>}{lesson.type && <> · {lesson.type}</>}</p>
      <Location place={lesson.place} />
      {children}
    </div>
  </section>
}

export function BalanceFigures({ balance }: { balance: Balance }) {
  return <dl className="grid gap-2 sm:grid-cols-3">{([
    ["לתשלום עכשיו", balance.dueAgorot],
    ["מתוכנן קדימה", balance.upcomingAgorot],
    ["שולם עד כה", balance.paidAgorot],
  ] as const).map(([label, amount]) => <div key={label} className="flex items-center justify-between gap-2 rounded-xl bg-muted px-4 py-3 sm:block">
    <dt className="text-sm text-muted-foreground">{label}</dt><dd className="shrink-0 text-lg font-extrabold tabular-nums"><bdi>{formatAgorot(amount)}</bdi></dd>
  </div>)}</dl>
}

export function Progress({ progress, audience, includeDetails = true }: { progress?: ProgressFacts; audience: Audience; includeDetails?: boolean }) {
  const title = audience === "learner" ? "ההתקדמות שלי" : "התקדמות"
  const seen = progress?.seen
  return <Section title={title}>
    <p>{progressWords(progress, audience)}</p>
    {!!progress?.total && <progress className="my-3 w-full accent-primary" value={progress.done} max={progress.total} aria-label={title} />}
    {includeDetails && !!seen?.understood.length && <div className="mt-4">
      <h3 className="font-bold">מה כבר הובן</h3>
      <ul className="mt-2 space-y-2">{seen.understood.map((skill, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2">{skill.title}<span className="rounded-full bg-muted px-2 py-1 text-sm">{skill.label}</span></li>)}</ul>
    </div>}
    {includeDetails && !!seen?.covered.length && <div className="mt-4">
      <h3 className="font-bold">נלמד בשיעורים, עוד בדרך</h3>
      <ul className="mt-2 list-inside list-disc">{seen.covered.map((title, index) => <li key={index}>{title}</li>)}</ul>
    </div>}
    {includeDetails && progress?.note && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-muted p-3">{progress.note}</p>}
  </Section>
}

export function LessonLog({ lessons = [], allowBooking = true }: { lessons?: FamilyLesson[]; allowBooking?: boolean }) {
  const past = lessons.filter(lesson => !lesson.upcoming).sort((a, b) => b.date.localeCompare(a.date))
  return <Section title="יומן שיעורים">
    {past.length ? <ul className="divide-y">{past.map((lesson, index) => <li key={index} className="py-3">
      <time dateTime={lesson.date} className={muted}>{formatDateHe(lesson.date)}</time>
      <p className="font-semibold">{lesson.topic}</p>{lesson.summary && <p>{lesson.summary}</p>}
    </li>)}</ul> : <>
      <p className={muted}>עדיין לא נרשמו שיעורים</p>
      {allowBooking && <a href="/booking" className={familyLink}>להזמנת שיעור</a>}
    </>}
  </Section>
}

export function HomeworkBadge({ homework }: { homework: FamilyHomework }) {
  const state = homeworkState(homework)
  return <span className={`self-start rounded-full px-2.5 py-1 text-sm font-semibold ${state === "open" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
    {state === "graded" && homework.grade ? GRADE_LABEL[homework.grade] : HOMEWORK_STATE_LABEL[state]}
  </span>
}

export function FormulaText({ text }: { text: string }) {
  return <span className="whitespace-pre-wrap break-words [&_.learning-math]:inline-block [&_.learning-math]:max-w-full [&_.learning-math]:overflow-x-auto [&_.learning-math]:align-middle" dangerouslySetInnerHTML={{ __html: mathText(text) }} />
}

export function FamilyError({ href }: { href: string }) {
  return <div className={familyPanel} role="alert">
    <p>לא הצלחנו לטעון את פרטי הלוח.</p>
    <a className={familyLink} href={href}>נסו שוב</a>
  </div>
}
