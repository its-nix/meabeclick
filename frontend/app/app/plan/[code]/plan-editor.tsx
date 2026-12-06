"use client"

import { useRef, useState, type FormEvent, type ReactNode } from "react"
import { ArrowDown, ArrowRight, ArrowUp, ChevronDown, ClipboardList, X } from "lucide-react"
import { Dialog } from "radix-ui"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { StaffPageHeading, staffContent, staffPanel as panel } from "../../dashboard/staff-ui"
import {
  EVIDENCES, EVIDENCE_LABEL, STATUSES, STATUS_LABEL, VISIBILITIES, VISIBILITY_LABEL, matchesPlanFilter,
  type Evidence, type FilterKind, type SkillStatus, type Visibility,
} from "../../../../../src/lib/plan-status"
import type { EventRow, PlanChange, PlanPageData, PlanRow, PlanSnapshot, ProgressSummary, SkillView, TopicView } from "../../../../../src/lib/plan-contracts"

const filters: { id: FilterKind; label: string }[] = [
  { id: "all", label: "הכול" }, { id: "recommended", label: "מומלץ עכשיו" },
  { id: "needs_review", label: "דורש חזרה" }, { id: "blocked", label: "חסומים" },
  { id: "changed", label: "שונה מאז השיעור" },
]

const field = "grid gap-1 text-sm font-semibold"
const control = "min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-base"
const primaryLink = "inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline-offset-4 hover:underline"

type Change = (input: PlanChange) => Promise<boolean>
type Plan = NonNullable<PlanPageData["plan"]>

function formatDate(value: string) {
  return new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeZone: "Asia/Jerusalem" }).format(new Date(value))
}

async function save<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "לא הצלחנו לשמור. נסו שוב.")
  return data
}

function PlanFields({ initial, disabled }: { initial?: PlanRow; disabled: boolean }) {
  return <>
    <label className={field}>מטרה<input className={control} name="goal" required maxLength={200} defaultValue={initial?.goal} placeholder="למשל: בגרות 5 יח״ל" disabled={disabled} /></label>
    <label className={field}>תאריך מבחן<input className={control} name="examDate" type="date" defaultValue={initial?.exam_date ?? ""} disabled={disabled} /></label>
    <label className={field}>מיקוד<input className={control} name="focus" maxLength={200} defaultValue={initial?.focus ?? ""} disabled={disabled} /></label>
  </>
}

function planFields(form: HTMLFormElement) {
  const data = new FormData(form)
  return { goal: String(data.get("goal") ?? "").trim(), examDate: String(data.get("examDate") ?? "") || null, focus: String(data.get("focus") ?? "").trim() || null }
}

function StructureActions({ node, busy, change }: { node: { id: number; visibility: Visibility }; busy: boolean; change: Change }) {
  return <div className="flex flex-wrap items-center gap-2">
    <label className="flex flex-wrap items-center gap-2 text-sm font-medium">תצוגה
      <select className="min-h-11 rounded-lg border border-input bg-background px-2 text-base" value={node.visibility} disabled={busy}
        onChange={event => { void change({ type: "visibility", nodeId: node.id, visibility: event.currentTarget.value as Visibility }) }}>
        {VISIBILITIES.map(value => <option key={value} value={value}>{VISIBILITY_LABEL[value]}</option>)}
      </select>
    </label>
    <Button type="button" variant="outline" size="icon" aria-label="העברה למעלה" disabled={busy} onClick={() => change({ type: "move", nodeId: node.id, direction: "up" })}><ArrowUp aria-hidden="true" /></Button>
    <Button type="button" variant="outline" size="icon" aria-label="העברה למטה" disabled={busy} onClick={() => change({ type: "move", nodeId: node.id, direction: "down" })}><ArrowDown aria-hidden="true" /></Button>
  </div>
}

function Disclosure({ title, progress, initialOpen, children }: { title: string; progress: ProgressSummary; initialOpen: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(initialOpen)
  return <details className="min-w-0 rounded-xl border border-border bg-background" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 p-3 text-start font-bold marker:hidden [&::-webkit-details-marker]:hidden">
      <ChevronDown size={18} aria-hidden="true" className={expanded ? "shrink-0 rotate-180" : "shrink-0"} />
      <span className="flex-1 break-words">{title}</span><span className="text-sm font-medium text-muted-foreground">{progress.completed}/{progress.total} הובנו</span>
    </summary>
    {expanded && <div className="grid gap-3 border-t border-border p-3">{children}</div>}
  </details>
}

function SkillEditor({ skill, events, busy, change, error }: { skill: SkillView; events: EventRow[]; busy: boolean; change: Change; error: string }) {
  const [open, setOpen] = useState(false)
  const [localResult, setLocalResult] = useState<"saved" | "failed">()
  const saveSkill: Change = async input => {
    setLocalResult(undefined)
    const saved = await change(input)
    setLocalResult(saved ? "saved" : "failed")
    return saved
  }
  const history = events.filter(event => event.type === "status" && event.node_id === skill.id)
    .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
  function statusSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void saveSkill({
      type: "status", nodeId: skill.id, status: String(form.get("status")) as SkillStatus,
      evidence: (form.get("evidence") || null) as Evidence | null, note: String(form.get("note") ?? "").trim() || null,
    })
  }
  return <Dialog.Root open={open} onOpenChange={value => { setOpen(value); setLocalResult(undefined) }}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0">
      <div className="min-w-0">
        <p className="break-words font-semibold">{skill.title}</p>
        <p className="flex flex-wrap gap-x-2 text-sm leading-6 text-muted-foreground">
          <span>{skill.coveredAt && skill.status === "not_checked" ? "נלמד, טרם נבדק" : STATUS_LABEL[skill.status]}</span>
          {skill.recommended && <span>· מומלץ עכשיו</span>}{skill.changed && <span>· עודכן מאז השיעור</span>}
          {skill.visibility === "paused" && <span>· מושהה</span>}
        </p>
      </div>
      <Dialog.Trigger asChild><Button variant="outline" type="button" aria-label={`עדכון סטטוס עבור ${skill.title}`}>עדכון</Button></Dialog.Trigger>
    </div>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
      <Dialog.Content dir="rtl" aria-describedby={undefined} className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl space-y-4 overflow-auto rounded-2xl border border-border bg-background p-4 shadow-xl sm:p-6">
        <div className="flex justify-between gap-2">
          <Dialog.Title className="self-center break-words text-xl font-extrabold">{skill.title}</Dialog.Title>
          <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="סגירה"><X aria-hidden="true" /></Button></Dialog.Close>
        </div>
        {localResult === "failed" && error && <p className="rounded-lg bg-destructive/10 p-3 text-destructive" role="alert">{error}</p>}
        {localResult === "saved" && <p className="text-sm font-semibold text-primary" role="status">השינויים נשמרו.</p>}
        {skill.blockedBy.length > 0 && <p className="rounded-lg bg-muted p-3 text-sm">יכולות קדם שעדיין לא הובנו · {skill.blockedBy.join(" · ")}</p>}
        <form className="grid gap-3" onSubmit={statusSubmit}>
          <label className={field}>סטטוס
            <select className={control} name="status" defaultValue={skill.status} disabled={busy}>{STATUSES.map(status => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}</select>
          </label>
          <label className={field}>מה הראה את זה?
            <select className={control} name="evidence" disabled={busy}><option value="">ללא תיעוד</option>{EVIDENCES.map(evidence => <option key={evidence} value={evidence}>{EVIDENCE_LABEL[evidence]}</option>)}</select>
          </label>
          <label className={field}>הערה<textarea name="note" className={control} rows={2} maxLength={1000} disabled={busy} /></label>
          <Button className="justify-self-start" type="submit" disabled={busy}>{busy ? "שומרים…" : "שמירת סטטוס"}</Button>
        </form>
        <StructureActions node={skill} busy={busy} change={saveSkill} />
        {!!skill.foundationSuggestions?.length && <div className="space-y-2" role="group" aria-label={`יכולות קדם עבור ${skill.title}`}>
          <h3 className="font-bold">יכולות קדם לחיזוק</h3>
          {skill.foundationSuggestions.map(foundation => <div key={foundation.ref} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-2">
            <span>{foundation.title}{foundation.grade && ` · ${foundation.grade}`}</span>
            <Button type="button" variant="outline" disabled={busy} aria-label={`הוספה לתכנית: ${foundation.title}`} onClick={() => saveSkill({ type: "attach_foundation", nodeId: skill.id, refs: [foundation.ref] })}>הוספה לתכנית</Button>
          </div>)}
        </div>}
        <div>
          <h3 className="mb-2 font-bold">היסטוריית סטטוס</h3>
          {history.length ? <ul className="divide-y divide-border">
            {history.map(event => <li key={event.id} className="py-2">
              <p className="font-semibold">{event.status && STATUS_LABEL[event.status]}</p>
              <p className="text-sm text-muted-foreground"><time dateTime={event.at}>{formatDate(event.at)}</time>{event.evidence && ` · ${EVIDENCE_LABEL[event.evidence]}`}</p>
              {event.note && <p className="whitespace-pre-wrap break-words">{event.note}</p>}
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">עדיין אין שינויי סטטוס ליכולת הזו.</p>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

function PlanTree({ topics, filter, events, busy, change, error }: { topics: TopicView[]; filter: FilterKind; events: EventRow[]; busy: boolean; change: Change; error: string }) {
  const visible = topics.filter(topic => topic.visibility !== "hidden").map(topic => ({
    ...topic,
    branches: topic.branches.filter(branch => branch.visibility !== "hidden").map(branch => ({
      ...branch, skills: branch.skills.filter(skill => matchesPlanFilter(skill, filter)),
    })).filter(branch => filter === "all" || branch.skills.length),
  })).filter(topic => filter === "all" || topic.branches.length)
  const hidden = topics.flatMap(topic => [
    ...(topic.visibility === "hidden" ? [topic] : []),
    ...topic.branches.flatMap(branch => [
      ...(branch.visibility === "hidden" ? [branch] : []),
      ...branch.skills.filter(skill => skill.visibility === "hidden"),
    ]),
  ])
  const totals = topics.reduce((result, topic) => ({
    total: result.total + topic.progress.total, completed: result.completed + topic.progress.completed,
  }), { total: 0, completed: 0 })

  return <section className={panel} aria-label="מפת למידה">
    <h2 className="mb-2 flex items-center gap-2 text-xl font-extrabold"><ClipboardList aria-hidden="true" size={22} />מפת למידה</h2>
    {!!totals.total && <div className="mb-4">
      <p className="text-sm text-muted-foreground">{totals.completed} מתוך {totals.total} יכולות הובנו</p>
      <progress aria-label="יכולות שהובנו" className="w-full accent-primary" value={totals.completed} max={totals.total} />
    </div>}
    {visible.length ? <div className="grid gap-2" key={filter}>
      {visible.map(topic => <Disclosure key={topic.id} title={topic.title} progress={topic.progress} initialOpen={filter !== "all"}>
        <StructureActions node={topic} busy={busy} change={change} />
        {topic.branches.map(branch => <Disclosure key={branch.id} title={branch.title} progress={branch.progress} initialOpen={filter !== "all"}>
          <StructureActions node={branch} busy={busy} change={change} />
          {branch.skills.map(skill => <SkillEditor key={skill.id} skill={skill} events={events} busy={busy} change={change} error={error} />)}
        </Disclosure>)}
      </Disclosure>)}
    </div> : <p className="text-muted-foreground">אין יכולות בסינון הזה. אפשר לבחור ״הכול״ כדי לראות את כל התכנית.</p>}
    {!!hidden.length && <details className="mt-4">
      <summary className="min-h-11 cursor-pointer py-2 font-bold">פריטים מוסתרים ({hidden.length})</summary>
      <ul className="divide-y divide-border">{hidden.map(node => <li key={node.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{node.title}</span><Button type="button" variant="outline" disabled={busy} onClick={() => change({ type: "visibility", nodeId: node.id, visibility: "active" })}>החזרה לתכנית</Button>
      </li>)}</ul>
    </details>}
  </section>
}

export function PlanEditor({ data, returnTo }: { data: PlanPageData; returnTo: string }) {
  const [plan, setPlan] = useState<Plan | null>(data.plan)
  const [filter, setFilter] = useState(data.filter)
  const [editingGoal, setEditingGoal] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const matchesLevel = data.templates.filter(template => template.fitsLevel)
  const [templateChoice, setTemplateChoice] = useState(matchesLevel.length === 1 ? matchesLevel[0].id : "")

  async function write(path: string, input: object, templateReview: Plan["templateReviewed"]) {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const result = await save<PlanSnapshot>(path, input)
      setPlan({ row: result.plan, tree: result.tree, events: result.events, templateReviewed: templateReview })
      setNotice("השינויים נשמרו.")
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "לא הצלחנו לשמור. נסו שוב.")
      return false
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const change: Change = async input => plan ? write(`/api/plans/${plan.row.id}/events`, input, plan.templateReviewed) : false

  function selectFilter(value: FilterKind) {
    setFilter(value)
    const url = new URL(location.href)
    url.searchParams.set("filter", value)
    history.replaceState(null, "", url)
  }

  return <main className={cn(staffContent, "max-w-5xl")} id="workspace-content">
    <nav aria-label="חזרה לסביבת העבודה" className="flex flex-wrap gap-4">
      <a href={returnTo} className={primaryLink}><ArrowRight size={18} aria-hidden="true" />חזרה לסביבת העבודה</a>
      <a href="/app/dashboard" className={primaryLink}>לוח הבקרה</a>
    </nav>
    <StaffPageHeading title={<bdi>{data.student.name}</bdi>} eyebrow="תכנית למידה" />
    {!!data.subjects.length && <nav aria-label="מקצועות" className="flex flex-wrap gap-2">
      {data.subjects.map(subject => <a key={subject.id} className={buttonVariants({ variant: data.current?.id === subject.id ? "default" : "outline" })}
        href={`?subject=${encodeURIComponent(subject.subject)}&returnTo=${encodeURIComponent(returnTo)}`}
        aria-current={subject.id === data.current?.id ? "page" : undefined}>{subject.subject}</a>)}
    </nav>}
    {error && <p className="rounded-xl bg-destructive/10 p-3 text-destructive" role="alert">{error}</p>}
    {notice && <p className="text-sm font-semibold text-primary" role="status">{notice}</p>}
    {plan ? <>
      <section className={panel}>
        <h2 className="mb-2 text-xl font-bold">מטרת הלמידה</h2>
        {editingGoal ? <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault()
          if (await change({ type: "goal", ...planFields(event.currentTarget) })) setEditingGoal(false)
        }}>
          <PlanFields initial={plan.row} disabled={busy} />
          <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>שמירה</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setEditingGoal(false)}>ביטול</Button></div>
        </form> : <>
          <p className="whitespace-pre-wrap break-words font-semibold">{plan.row.goal}</p>
          {plan.row.exam_date && <p className="text-muted-foreground">מבחן · {formatDate(plan.row.exam_date)}</p>}
          {plan.row.focus && <p className="break-words text-muted-foreground">מיקוד · {plan.row.focus}</p>}
          <Button type="button" variant="outline" className="mt-3" onClick={() => setEditingGoal(true)}>עריכה</Button>
        </>}
        {!plan.templateReviewed && <p className="mt-3 rounded-xl bg-muted p-3 text-sm">התבנית טרם נסקרה.</p>}
      </section>
      <div className="flex flex-wrap gap-2" role="group" aria-label="סינון מפת למידה">
        {filters.map(option => <Button key={option.id} type="button" variant={option.id === filter ? "default" : "outline"} aria-pressed={option.id === filter}
          onClick={() => selectFilter(option.id)}>{option.label}</Button>)}
      </div>
      <PlanTree topics={plan.tree} filter={filter} events={plan.events} busy={busy} change={change} error={error} />
    </> : <section className={panel}>
      <h2 className="text-xl font-bold">אין עדיין תכנית{data.current ? ` ל${data.current.subject}` : ""}</h2>
      {!data.templates.length ? <p className="mt-2 text-muted-foreground">אין תבנית זמינה למקצוע הזה כרגע.</p> : <>
        {!matchesLevel.length && <p className="mt-2 rounded-xl bg-muted p-3 text-sm">{data.current?.level ? `הרמה שנמסרה (${data.current.level}) אינה תואמת לאף תבנית זמינה.` : "לא נמסרה רמה מתאימה."} בחרו תבנית במפורש או עדכנו את הרמה.</p>}
        <form className="mt-4 grid gap-3" onSubmit={event => {
          event.preventDefault()
          if (!data.current || !templateChoice) return
          void write("/api/plans", { ...planFields(event.currentTarget), code: data.student.code, subject: data.current.subject, templateId: templateChoice },
            data.templates.find(template => template.id === templateChoice)?.reviewed ?? null)
        }}>
          <label className={field}>תבנית<select className={control} required value={templateChoice} disabled={busy} onChange={event => setTemplateChoice(event.currentTarget.value)}>
            <option value="" disabled>בחרו תבנית</option>
            {data.templates.map(template => <option key={template.id} value={template.id}>{[
              template.track,
              template.reviewed ? `נסקר ע״י ${template.reviewed.by}` : "התבנית טרם נסקרה",
              data.current?.level && `${template.fitsLevel ? "מתאים" : "לא מתאים"} ל${data.current.level}`,
            ].filter(Boolean).join(" · ")}</option>)}
          </select></label>
          <PlanFields disabled={busy} />
          <Button type="submit" disabled={busy || !templateChoice} className="justify-self-start">{busy ? "יוצרים…" : "יצירת תכנית"}</Button>
        </form>
      </>}
    </section>}
  </main>
}
