import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowUpLeft, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronDown, Gamepad2, House, Wallet } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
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

export const familyPanel = "min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-6"
export const muted = "text-sm leading-6 text-muted-foreground"
export const familyLink = "inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline"

/** `compactBrand` keeps a crowded phone header (the parent's student switcher) on one row: the wordmark stays the link's name but only the mark shows. */
export function FamilyHeader({ parent = false, compactBrand = false, children }: { parent?: boolean; compactBrand?: boolean; children: ReactNode }) {
  return (
    <header className="border-b border-border bg-card [padding-block-start:env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:gap-x-4 sm:px-8">
        <a href={parent ? "/app/parent" : "/app/student"} className="inline-flex min-h-11 items-center gap-2 text-lg font-extrabold">
          <img src={BRAND_LOGO_SRC} alt="" width={36} height={28} className="shrink-0" />
          <span className={compactBrand ? "max-sm:sr-only" : undefined}>מאה בקליק</span>
          {parent && <span className="ms-2 hidden border-s border-border ps-3 text-sm font-medium text-muted-foreground sm:inline">דף ההורים</span>}
        </a>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {children}
          <ThemeToggle />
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

export const navItem = "relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-b-xl px-1 text-center text-xs font-bold leading-tight text-muted-foreground before:absolute before:inset-x-4 before:top-0 before:h-0.5 before:rounded-full hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:text-primary aria-[current=page]:before:bg-primary sm:min-h-14 sm:flex-row sm:gap-2 sm:text-sm"

/** With the assistant tab in the bar, an adult student's payments move to the header to keep the bar at five items. */
export function PaymentsLink({ code, active = false }: { code: string; active?: boolean }) {
  return <Link prefetch={false} href={boardHref(code, "payments")} aria-current={active ? "page" : undefined}
    className={buttonVariants({ variant: active ? "secondary" : "ghost" })}><Wallet aria-hidden="true" />תשלומים</Link>
}

/** `extra` is the assistant tab, a button that opens the chat; it sits last in the bar. */
export function FamilyNav({ code, active, parent = false, isSelf = false, extra }: { code: string; active: FamilyView; parent?: boolean; isSelf?: boolean; extra?: ReactNode }) {
  return (
    <nav aria-label="ניווט ראשי" className="sticky bottom-0 z-20 border-t border-border bg-card px-2 pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto grid max-w-xl auto-cols-fr grid-flow-col gap-1 sm:gap-2">
        {familyViews(parent, isSelf).filter(id => !extra || parent || id !== "payments").map(id => {
          const { icon: Icon, label } = navigation[id]
          return <Link key={id} prefetch={false} href={boardHref(code, id, parent)} aria-current={id === active ? "page" : undefined}
            className={navItem}>
            <Icon size={18} aria-hidden="true" className="shrink-0" />{label}
          </Link>
        })}
        {extra}
      </div>
    </nav>
  )
}

export function FamilyMain({ children, student = false }: { children: ReactNode; student?: boolean }) {
  return <main id={student ? "student-content" : "parent-content"} className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-3 px-4 pt-4 sm:gap-6 sm:px-8 sm:pt-8 pb-4 sm:pb-8">{children}</main>
}

export function FamilyTitle({ children, identity, description, actions }: {
  children: ReactNode; identity?: ReactNode; description?: ReactNode; actions?: ReactNode
}) {
  return <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-border pb-3 sm:gap-y-4 sm:pb-6">
    <div className="min-w-0">
      {identity && <p className="mb-1 font-semibold text-primary [overflow-wrap:anywhere]">{identity}</p>}
      <h1 className="min-w-0 text-3xl font-extrabold leading-[1.1] [overflow-wrap:anywhere] sm:text-5xl">{children}</h1>
      {description && <p className={`mt-1 max-w-2xl sm:mt-2 ${muted}`}>{description}</p>}
    </div>
    {actions}
  </header>
}

/** `hideTitle` keeps the heading for assistive tech but drops it from the screen, for a card whose page heading already says the same. */
export function Section({ title, titleId, action, hideTitle, children }: { title: string; titleId?: string; action?: ReactNode; hideTitle?: boolean; children: ReactNode }) {
  return <section className="min-w-0" aria-labelledby={titleId}>
    <Card className="gap-3 py-4 sm:gap-4 sm:py-6">
      {hideTitle ? <h2 id={titleId} className="sr-only">{title}</h2> : <CardHeader className={action ? "flex items-center justify-between gap-3 px-4 sm:px-6" : "gap-0 px-4 sm:px-6"}>
        <h2 id={titleId} className="min-w-0 flex-1 text-xl font-extrabold leading-snug [overflow-wrap:anywhere]">{title}</h2>
        {action}
      </CardHeader>}
      <CardContent className="px-4 sm:px-6">{children}</CardContent>
    </Card>
  </section>
}

export function ConnectGoogle({ enabled, linked, next }: { enabled: FamilyGoogleStatus["googleEnabled"]; linked: boolean; next: string }) {
  if (!enabled || linked) return null
  return (
    <aside className="rounded-xl border border-border bg-card px-4 py-0.5 sm:px-6 sm:py-2" aria-label="כניסה קלה בפעם הבאה">
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-semibold">חיבור חשבון Google <ChevronDown size={17} aria-hidden="true" className="text-primary motion-safe:transition-transform group-open:rotate-180" /></summary>
        <p className={muted}>מחברים פעם אחת, ומאז נכנסים עם Google בלי לחכות לקישור חדש.</p>
        <form className="my-3" method="POST" action="/auth/google/start">
          <input type="hidden" name="intent" value="link" />
          <input type="hidden" name="next" value={next} />
          <button type="submit" className={buttonVariants({ variant: "outline" })}>חיבור חשבון Google <ArrowUpLeft size={16} aria-hidden="true" /></button>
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
  return <section className={`${familyPanel} grid content-start gap-4`}>
    <div className="flex items-center gap-3 border-b border-border pb-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary"><CalendarDays size={19} aria-hidden="true" /></span>
      <h2 className="font-extrabold text-primary">השיעור הבא</h2>
    </div>
    <div className="min-w-0">
      <p className="text-2xl font-extrabold leading-tight sm:text-3xl"><time dateTime={lesson.date}>{formatDateHe(lesson.date)}</time></p>
      {(lesson.time || lesson.type) && <p className={`mt-1 ${muted}`}>{lesson.time && <>בשעה <bdi>{lesson.time}</bdi></>}{lesson.time && lesson.type && " · "}{lesson.type}</p>}
    </div>
    {(lesson.place?.mode || children) && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <Location place={lesson.place} />
      {children}
    </div>}
  </section>
}

export function BalanceFigures({ balance }: { balance: Balance }) {
  return <dl className="grid divide-y divide-border overflow-hidden rounded-xl border border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:divide-x-reverse">{([
    ["לתשלום עכשיו", balance.dueAgorot],
    ["לשיעורים הבאים", balance.upcomingAgorot],
    ["שולם עד כה", balance.paidAgorot],
  ] as const).map(([label, amount], index) => <div key={label} className={`flex items-center justify-between gap-2 px-4 py-3 sm:grid sm:gap-1 sm:py-4 ${index === 0 ? "bg-secondary text-primary" : "bg-card"}`}>
    <dt className="text-sm font-medium text-muted-foreground">{label}</dt><dd className="shrink-0 text-xl font-extrabold tabular-nums sm:text-2xl"><bdi>{formatAgorot(amount)}</bdi></dd>
  </div>)}</dl>
}

export function Progress({ progress, audience, includeDetails = true, hideTitle }: { progress?: ProgressFacts; audience: Audience; includeDetails?: boolean; hideTitle?: boolean }) {
  const title = audience === "learner" ? "ההתקדמות שלי" : "התקדמות"
  const seen = progress?.seen
  return <Section title={title} hideTitle={hideTitle}>
    <p>{progressWords(progress, audience)}</p>
    {!!progress?.total && <progress className="mt-3 block h-2 w-full overflow-hidden rounded-full accent-primary" value={progress.done} max={progress.total} aria-label={title} />}
    {includeDetails && !!seen?.understood.length && <div className="mt-4">
      <h3 className="font-bold">מה כבר ברור</h3>
      <ul className="mt-1 divide-y divide-border">{seen.understood.map((skill, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-2">{skill.title}<span className="rounded-md bg-muted px-2 py-0.5 text-sm">{skill.label}</span></li>)}</ul>
    </div>}
    {includeDetails && !!seen?.covered.length && <div className="mt-4">
      <h3 className="font-bold">נלמד בשיעורים, עוד מתרגלים</h3>
      <ul className="mt-2 list-inside list-disc">{seen.covered.map((title, index) => <li key={index}>{title}</li>)}</ul>
    </div>}
    {includeDetails && progress?.note && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-muted p-3">{progress.note}</p>}
  </Section>
}

export function LessonLog({ lessons = [], allowBooking = true }: { lessons?: FamilyLesson[]; allowBooking?: boolean }) {
  const past = lessons.filter(lesson => !lesson.upcoming).sort((a, b) => b.date.localeCompare(a.date))
  return <Section title="יומן שיעורים">
    {past.length ? <ul className="divide-y divide-border">{past.map((lesson, index) => <li key={index} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[minmax(8rem,auto)_minmax(0,1fr)]">
      <time dateTime={lesson.date} className={muted}>{formatDateHe(lesson.date)}</time>
      <div className="min-w-0"><p className="font-semibold">{lesson.topic}</p>{lesson.summary && <p className="max-w-prose">{lesson.summary}</p>}</div>
    </li>)}</ul> : <>
      <p className={muted}>עוד אין שיעורים שהתקיימו. אחרי כל שיעור יופיעו כאן הנושא והסיכום.</p>
      {allowBooking && <a href="/booking" className={familyLink}>קביעת שיעור</a>}
    </>}
  </Section>
}

export function HomeworkBadge({ homework }: { homework: FamilyHomework }) {
  const state = homeworkState(homework)
  return <span className={`self-start rounded-md px-2.5 py-1 text-sm font-semibold leading-tight ${state === "open" ? "bg-secondary text-primary" : "bg-muted text-muted-foreground"}`}>
    {state === "graded" && homework.grade ? GRADE_LABEL[homework.grade] : HOMEWORK_STATE_LABEL[state]}
  </span>
}

export function FormulaText({ text }: { text: string }) {
  return <span className="whitespace-pre-wrap break-words [&_.learning-math]:inline-block [&_.learning-math]:max-w-full [&_.learning-math]:overflow-x-auto [&_.learning-math]:align-middle" dangerouslySetInnerHTML={{ __html: mathText(text) }} />
}

export function FamilyError({ href }: { href: string }) {
  return <div className={familyPanel} role="alert">
    <p>לא הצלחנו לטעון את הדף האישי.</p>
    <a className={familyLink} href={href}>לנסות שוב</a>
  </div>
}
