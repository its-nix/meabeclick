"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowUpLeft, BookOpen, Link2, LogOut, Wallet } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { BalanceFigures, HomeworkBadge, FormulaText, Section, familyLink, familyPanel, muted, boardHref } from "./family-ui"
import { PAYBOX_LINK } from "../../src/lib/contact"
import { formatDateHe, KIND_LABEL, paidLabelHe, STATUS_LABEL, type Audience, type Balance, type Charge } from "../../src/lib/family-format"
import type { FamilyHomework } from "../../src/lib/family-homework"
import type { FamilyPortal, HomeworkSubmission, ParentBoard, StudentBoard } from "../../src/lib/family-frontend"
import { homeworkProblems } from "../../src/lib/homework-display"
import { formatAgorot } from "../../src/lib/plans"
import { trackProduct } from "../../src/lib/product-analytics"

export function jsonRequest(method: string, data: object): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  }
}

export function SignOut() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function signOut() {
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/family", { method: "DELETE" })
      if (!response.ok) throw new Error("Sign-out failed")
      location.assign("/portal")
    } catch {
      setError("לא הצלחנו לצאת. נסו שוב.")
      setBusy(false)
    }
  }
  return <div>
    <Button size="sm" variant="ghost" type="button" className="min-h-11" onClick={signOut} disabled={busy}><LogOut className="scale-x-[-1]" aria-hidden="true" />{busy ? "יוצאים…" : "יציאה"}</Button>
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </div>
}

export function StudentSwitcher({ selected, students, view }: Pick<ParentBoard, "selected" | "students"> & { view: "home" | "progress" | "payments" }) {
  if (students.length < 2 || !selected) return null
  return <select aria-label="בחירת תלמיד/ה" className="min-h-11 max-w-36 rounded-lg border border-input bg-card px-2.5 text-base sm:max-w-60" value={selected}
    onChange={event => location.assign(event.currentTarget.value ? boardHref(event.currentTarget.value, view, true) : "/app/parent")}>
    <option value="">כל התלמידים שלי</option>
    {students.map(student => <option key={student.code} value={student.code}>{student.emoji} {student.name}</option>)}
  </select>
}

export function StudentInvitation({ code, name, googleEnabled }: { code: string; name: string; googleEnabled: boolean }) {
  const [share, setShare] = useState<{ link: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copy, setCopy] = useState<"ready" | "copied" | "show">("ready")
  async function createInvitation() {
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/student-link", jsonRequest("POST", { code }))
      if (!response.ok) throw new Error("Could not issue invitation")
      const result = await response.json()
      setCopy("ready")
      setShare(result)
    } catch {
      setError("לא הצלחנו להכין את הקישור. נסו שוב.")
    } finally {
      setBusy(false)
    }
  }

  async function copyInvitation() {
    if (!share) return
    try {
      await navigator.clipboard.writeText(share.link)
      setCopy("copied")
    } catch {
      setCopy("show")
    }
  }

  return <Section title={`הזמנה ל${name}`}>
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="outline" className="max-w-full whitespace-normal text-start">
        <a href={boardHref(code)}><span className="min-w-0 wrap-break-word">לפתיחת הלוח של {name}</span><ArrowUpLeft aria-hidden="true" /></a>
      </Button>
      {!share && <Button type="button" variant="secondary" onClick={createInvitation} disabled={busy}>{busy ? "מכינים הזמנה…" : "הזמנה בוואטסאפ"}</Button>}
    </div>
    {share && <div className="mt-4 grid gap-3">
      <p role="status">ההזמנה מוכנה. הקישור תקף ל־48 שעות ולכניסה אחת. {googleEnabled && "אפשר לחבר Google לכניסות הבאות."}</p>
      <div className="flex flex-wrap gap-2">
        <a className={buttonVariants()} target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${share.name}, זה הדף שלך במאה בקליק:\n${share.link}`)}`}>שליחה בוואטסאפ</a>
        <Button type="button" variant="outline" onClick={copyInvitation}><Link2 aria-hidden="true" />{copy === "copied" ? "הועתק" : "העתקת קישור"}</Button>
      </div>
      {copy === "show" && <label className="grid gap-1 text-sm font-medium">קישור להזמנה<input className="min-h-11 min-w-0 rounded-lg border px-2 text-base" dir="ltr" readOnly value={share.link} onFocus={event => event.currentTarget.select()} /></label>}
      <Button type="button" variant="ghost" className="justify-self-start" onClick={createInvitation} disabled={busy}>{busy ? "מכינים…" : "הכנת הזמנה חדשה"}</Button>
      <p className={muted}>הזמנה חדשה מחליפה קישורים שטרם שימשו. מכשירים שכבר נכנסו נשארים מחוברים.</p>
    </div>}
    {error && <p className="mt-2 text-sm text-destructive" role="alert">{error}</p>}
  </Section>
}

export function Payments({ balance, charges = [], audience, studentName }: { balance?: Balance | null; charges?: Charge[]; audience: Audience; studentName?: string }) {
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [claimed, setClaimed] = useState<number[]>([])

  async function claim(id: number) {
    setBusy(id)
    setError("")
    void trackProduct("payment_claim_started")
    try {
      const response = await fetch("/api/payments/claim", jsonRequest("POST", { id }))
      if (!response.ok) throw new Error("Could not claim payment")
      if ((await response.json()).result === "claimed") void trackProduct("payment_claim_submitted")
      setClaimed(ids => [...ids, id])
    } catch {
      void trackProduct("payment_claim_failed")
      setError("לא הצלחנו לשמור. נסו שוב.")
    } finally {
      setBusy(null)
    }
  }

  return <Section title={audience === "learner" ? "התשלומים שלי" : "תשלומים"}>
    {balance && <BalanceFigures balance={balance} />}
    {balance && audience === "parent" && <p className={`mt-3 ${muted}`}>הסכומים הם של כל המשפחה. הרשימה למטה היא של {studentName}.</p>}
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <a className={buttonVariants()} href={PAYBOX_LINK} target="_blank" rel="noopener noreferrer"><Wallet size={17} aria-hidden="true" />לתשלום ב-PayBox</a>
      <p className={muted}>התשלום אחרי כל שיעור.</p>
    </div>
    {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
    {charges.length ? <ul className="mt-5 divide-y divide-border border-t border-border" aria-label="חיובים">
      {charges.map(charge => <li key={charge.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-4">
        <div>
          <time dateTime={charge.date} className="font-extrabold">{formatDateHe(charge.date)}</time>
          <p className={muted}>{KIND_LABEL[charge.kind] ?? charge.kind}</p>
        </div>
        <div className="grid justify-items-end gap-0.5 text-end">
          <strong className={`text-lg tabular-nums ${charge.status === "void" ? "text-muted-foreground line-through" : ""}`}><bdi>{formatAgorot(charge.amount_agorot)}</bdi></strong>
          <span className={muted}>{charge.status === "paid" ? paidLabelHe(charge.paid_at) : STATUS_LABEL[charge.status] ?? charge.status}</span>
          {charge.status === "paid" && <a className={familyLink} href={`/app/receipt/${charge.id}`} onClick={() => void trackProduct("payment_receipt_opened")}>אישור תשלום</a>}
          {charge.status === "owed" && (charge.claimed_at || claimed.includes(charge.id)
            ? <span className={muted} role="status">ממתין לאישור</span>
            : <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={busy !== null} onClick={() => claim(charge.id)}>{busy === charge.id ? "שומרים…" : "שילמתי"}</Button>)}
        </div>
      </li>)}
    </ul> : <p className={`mt-4 ${muted}`}>אין עדיין חיובים</p>}
  </Section>
}

export function StudentHomework({ initial, student }: { initial: FamilyPortal; student: StudentBoard }) {
  const router = useRouter()
  const [result, setResult] = useState<HomeworkSubmission>()
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState("")
  const byId = result && new Map(result.homework.map(item => [item.id, item]))
  const homework = (initial.homework ?? [])
    .filter(item => !byId || item.id == null || byId.has(item.id))
    .map(item => item.id != null && byId?.has(item.id) ? { ...item, ...byId.get(item.id) } : item)
  const nativeIds = new Set(student.nativeHomeworkIds)
  const written = homework.filter(item => item.id == null || !nativeIds.has(item.id))
  const submitted = homework.filter(item => item.submitted || item.graded).length
  const progress = result?.progress ?? initial.progress

  async function toggle(item: FamilyHomework) {
    if (item.id == null || item.graded) return
    setBusy(item.id)
    setError("")
    try {
      const response = await fetch(`/api/portal/${encodeURIComponent(student.code)}/homework`, jsonRequest("PATCH", { id: item.id, submitted: !item.submitted }))
      if (!response.ok) throw new Error("Could not save homework")
      setResult(await response.json())
      router.refresh()
    } catch {
      setError("לא הצלחנו לשמור. נסו שוב.")
    } finally {
      setBusy(null)
    }
  }

  function submitButton(item: FamilyHomework, title: string) {
    if (item.id == null || item.graded) return null
    const label = item.submitted ? "ביטול הגשה" : "סיימתי"
    return <Button type="button" className="mt-4 min-h-11" variant={item.submitted ? "outline" : "default"} disabled={busy !== null}
      aria-label={`${label} — ${title}`} aria-pressed={item.submitted} aria-busy={busy === item.id} onClick={() => toggle(item)}>{busy === item.id ? "שומרים…" : label}</Button>
  }

  return <>
    {homework.length ? <div className={`${familyPanel} grid gap-3`}>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary"><BookOpen size={19} aria-hidden="true" /></span>
        <div>
          <p role="status" className="font-extrabold">{submitted} מתוך {homework.length} מטלות בכתב הוגשו או נבדקו</p>
          <p className={muted}>המורה בודקת את המטלה אחרי ההגשה.</p>
        </div>
      </div>
      <progress className="block h-2 w-full overflow-hidden rounded-full accent-primary" aria-label="הגשת מטלות בכתב" max={homework.length} value={submitted} />
    </div> : <p className={familyPanel}>עוד אין שיעורי בית להצגה. מטלות חדשות יופיעו כאן.</p>}
    {progress?.kind === "skills" && <Section title="שליטה במיומנויות">
      <p>{progress.done} מתוך {progress.total} יכולות בתכנית כבר בוצעו</p>
      {!!progress.total && <progress className="mt-3 block h-2 w-full overflow-hidden rounded-full accent-primary" aria-label="שליטה במיומנויות" value={progress.done} max={progress.total} />}
    </Section>}
    {error && <p className="text-destructive" role="alert">{error}</p>}
    {student.nativeHomework.map(document => {
      const item = homework.find(entry => entry.id === document.homeworkId)
      return item && <article key={document.url} className={familyPanel}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-border pb-3"><h2 className="min-w-0 text-xl font-extrabold"><FormulaText text={item.task} /></h2><HomeworkBadge homework={item} /></div>
        <a className={familyLink} href={document.url} target="_blank" rel="noopener noreferrer">פתיחת מטלה ב־Google Docs</a>
        {document.forwardable && <p className={muted}>כל מי שמקבל את הקישור יכול לערוך את המסמך.</p>}
        {submitButton(item, item.task)}
      </article>
    })}
    {written.map((item, index) => {
      const title = `מטלה ${index + 1}`
      const problems = homeworkProblems(item.task)
      return <article key={item.id ?? index} className={familyPanel}>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold">{title}</h2>
            {item.skill && <p className={muted}>מתרגלים · {item.skill}</p>}
            {item.assigned && <p className={muted}>ניתן ב־{formatDateHe(item.assigned)}</p>}
            {item.due && <p className={muted}>להגשה עד {formatDateHe(item.due)}</p>}
          </div>
          <HomeworkBadge homework={item} />
        </header>
        <ol className="mt-4 divide-y divide-border rounded-xl border border-border bg-muted/40" aria-label={`תרגילים ב${title}`}>
          {problems.map((problem, problemIndex) => <li key={problemIndex} className="min-w-0 p-3 sm:p-4">
            {problems.length > 1 && <h3 className="mb-1 font-bold">תרגיל {problemIndex + 1}</h3>}
            {problem.context && <p><FormulaText text={problem.context} /></p>}
            {!!problem.data.length && <ul className="my-2 list-inside list-disc">{problem.data.map((datum, dataIndex) => <li key={dataIndex}><FormulaText text={datum} /></li>)}</ul>}
            <p className="font-semibold"><FormulaText text={problem.instruction} /></p>
          </li>)}
        </ol>
        {submitButton(item, title)}
      </article>
    })}
  </>
}
