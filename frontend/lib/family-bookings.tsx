"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarDays } from "lucide-react"
import { Dialog } from "radix-ui"
import { Button } from "@/components/ui/button"
import { Section, Location, muted } from "./family-ui"
import { jsonRequest } from "./family-client"
import { lessonWhen } from "../../src/lib/dates"
import type { FamilyUpcomingBookings } from "../../src/lib/family-frontend"
import { formatDateHe } from "../../src/lib/family-format"
import { lessonPlace } from "../../src/lib/lesson-mode"
import type { CancelOutcome, MoveOutcome, UpcomingBooking } from "../../src/lib/server/booking-contracts"

const movableMinutes = [45, 90, 135]

const cancelFailure: Record<string, string> = {
  "not-found": "לא מצאנו את השיעור הזה, כנראה שהוא כבר השתנה. בדקו את הרשימה המעודכנת.",
  "not-allowed": "את השיעור הזה אי אפשר לבטל מכאן. כתבו לנו בוואטסאפ ונסדר את זה.",
  "already-cancelled": "השיעור כבר בוטל.",
  started: "השיעור כבר התחיל או הסתיים, ולכן אי אפשר לבטל אותו.",
}

const moveFailure: Record<string, string> = {
  "not-found": "לא מצאנו את השיעור הזה, כנראה שהוא כבר השתנה. בדקו את הרשימה המעודכנת.",
  "not-allowed": "את השיעור הזה אי אפשר להזיז מכאן. כתבו לנו בוואטסאפ ונסדר את זה.",
  started: "השיעור כבר התחיל, ולכן אי אפשר להזיז אותו.",
  cancelled: "השיעור הזה בוטל, ולכן אי אפשר להזיז אותו.",
}

type Notice = { text: string; error?: boolean }

function dateText(start: string) {
  const when = lessonWhen(start)
  return `${formatDateHe(when.date)} בשעה ${when.time}`
}

export function UpcomingLessons({ initial, studentId, childrenByStudent, joinLinks = false }: {
  initial: UpcomingBooking[] | null
  studentId?: number
  /** The student's home hides its "next lesson" card once the list holds a booking, so the list carries the join link; the parent page's card already has it. */
  joinLinks?: boolean
  childrenByStudent?: { id: number; name: string }[]
}) {
  const router = useRouter()
  const [bookings, setBookings] = useState(initial)
  const [notice, setNotice] = useState<Notice>()
  const [moving, setMoving] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => setBookings(initial), [initial])

  async function reload() {
    try {
      const response = await fetch("/api/bookings", { cache: "no-store" })
      if (!response.ok) throw new Error("Could not load bookings")
      const data: FamilyUpcomingBookings = await response.json()
      setBookings(data.bookings)
    } catch {
      setBookings(null)
    }
  }

  async function refresh(result: Notice) {
    setNotice(result)
    await reload()
    router.refresh()
  }

  const list = (bookings ?? []).filter(booking => studentId === undefined || booking.studentId === studentId)
  const groups = childrenByStudent?.map(student => ({
    id: student.id,
    name: student.name,
    rows: list.filter(booking => booking.studentId === student.id),
  })) ?? [{ id: 0, name: "", rows: list }]

  return <Section title="השיעורים הקרובים" titleId="upcoming-lessons-title">
    {notice && <p className={`mb-4 rounded-xl p-3 ${notice.error ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    {bookings === null ? <div role="alert"><p>לא הצלחנו לטעון את השיעורים הקרובים.</p><Button variant="outline" type="button" className="mt-2" onClick={() => reload().then(() => router.refresh())}>לנסות שוב</Button></div> :
      <div className="grid gap-4">
        {groups.map(group => <section key={group.id} aria-label={group.name ? `השיעורים של ${group.name}` : undefined}>
          {group.name && <h3 className="mb-2 font-extrabold">{group.name}</h3>}
          {!group.rows.length ? <p className={muted}>אין שיעורים קרובים{group.name ? ` ל${group.name}` : ""}.</p> : <ul className="divide-y divide-border border-t border-border">
            {group.rows.map(booking => {
              const { date, time } = lessonWhen(booking.start)
              const place = lessonPlace(booking.mode === "in-person" ? "in_person" : booking.mode, joinLinks ? booking.meetUrl : null)
              return <li key={booking.bookingId} data-booking={booking.bookingId} className="min-w-0 py-3">
                <div className="flex flex-wrap items-start gap-3 sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-primary"><CalendarDays size={17} aria-hidden="true" /></span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-bold">
                        <time dateTime={booking.start}>{formatDateHe(date)} · <bdi>{time}</bdi></time>
                        {booking.status === "cancelled" && <span className="rounded-md bg-muted px-2 text-xs text-muted-foreground">בוטל</span>}
                      </div>
                      <p className={muted}>
                        {!group.name && <>{booking.studentName} · </>}
                        {booking.teacherName ? `עם ${booking.teacherName}` : "שיבוץ מורה בקרוב"} · {booking.durationMin} דק׳
                      </p>
                      {booking.status === "confirmed" && <Location place={place} />}
                    </div>
                  </div>
                  {(booking.canMove || booking.canCancel) && <div className="flex flex-wrap items-center gap-2">
                    {booking.canMove && (movableMinutes.includes(booking.durationMin)
                      ? <Button type="button" variant="outline" disabled={busy} aria-expanded={moving === booking.bookingId} onClick={() => setMoving(current => current === booking.bookingId ? null : booking.bookingId)}>שינוי מועד</Button>
                      : <span className={muted}>להזזת השיעור הזה כתבו לנו בוואטסאפ.</span>)}
                    {booking.canCancel && <CancelLesson booking={booking} busy={busy} setBusy={setBusy} onResult={refresh} />}
                  </div>}
                </div>
                {moving === booking.bookingId && <MoveLesson booking={booking} busy={busy} setBusy={setBusy}
                  onClose={() => setMoving(null)} onReload={reload} onMoved={async start => {
                    setMoving(null)
                    await refresh({ text: `השיעור הועבר ל${dateText(start)}.` })
                  }} />}
              </li>
            })}
          </ul>}
        </section>)}
      </div>}
  </Section>
}

function CancelLesson({ booking, busy, setBusy, onResult }: {
  booking: UpcomingBooking
  busy: boolean
  setBusy: (value: boolean) => void
  onResult: (notice: Notice) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  async function cancel() {
    setBusy(true)
    let result: Notice
    try {
      const response = await fetch("/api/bookings", jsonRequest("POST", { action: "cancel", bookingId: booking.bookingId }))
      const outcome: CancelOutcome = await response.json()
      if (outcome.ok) {
        result = { text: outcome.paidChargeIdsNeedingReview.length
          ? "השיעור בוטל. נבדוק את התשלום ששילמתם עליו ונחזור אליכם."
          : "השיעור בוטל." }
      } else {
        result = { error: true, text: cancelFailure[outcome.reason] ?? "לא הצלחנו לבטל את השיעור. נסו שוב בעוד רגע, או כתבו לנו בוואטסאפ." }
      }
    } catch {
      result = { error: true, text: "לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב." }
    }
    setOpen(false)
    try {
      await onResult(result)
    } finally {
      setBusy(false)
    }
  }

  return <Dialog.Root open={open} onOpenChange={value => { if (!busy) setOpen(value) }}>
    <Dialog.Trigger asChild><Button type="button" variant="outline" disabled={busy} className="text-destructive">ביטול השיעור</Button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
      <Dialog.Content dir="rtl" className="fixed inset-x-4 top-1/2 z-50 mx-auto grid max-w-md -translate-y-1/2 gap-4 rounded-2xl border border-border bg-card p-6 shadow-xl"
        onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
        onInteractOutside={event => { if (busy) event.preventDefault() }}>
        <Dialog.Title className="text-xl font-bold">לבטל את השיעור?</Dialog.Title>
        <Dialog.Description className="text-muted-foreground">
          <strong>{booking.studentName}</strong> · {dateText(booking.start)}. אם עוד לא שילמתם על השיעור, החיוב יבוטל. אם כבר שילמתם או סימנתם ״שילמתי״, נבדוק את התשלום ונחזור אליכם.
        </Dialog.Description>
        <div className="flex flex-wrap gap-2">
          <Dialog.Close asChild><Button type="button" variant="outline" disabled={busy}>לא, להשאיר</Button></Dialog.Close>
          <Button type="button" variant="destructive" onClick={cancel} disabled={busy}>{busy ? "מבטלים…" : "כן, לבטל את השיעור"}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

type Slot = { start: string; end: string; dateLabel: string; timeLabel: string }

function MoveLesson({ booking, busy, setBusy, onClose, onReload, onMoved }: {
  booking: UpcomingBooking
  busy: boolean
  setBusy: (value: boolean) => void
  onClose: () => void
  onReload: () => Promise<void>
  onMoved: (start: string) => Promise<void>
}) {
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [refreshCount, setRefreshCount] = useState(0)
  const [day, setDay] = useState("")
  const [picked, setPicked] = useState<Slot>()
  const [error, setError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setSlots(null)
      setLoadFailed(false)
      setPicked(undefined)
      try {
        const response = await fetch(`/api/availability?bookingId=${booking.bookingId}`, { cache: "no-store", signal: controller.signal })
        if (!response.ok) throw new Error("Could not load slots")
        const result: { slots?: Slot[]; error?: string } = await response.json()
        if (result.error) throw new Error(result.error)
        if (controller.signal.aborted) return
        setSlots(result.slots ?? [])
        setDay(result.slots?.[0]?.dateLabel ?? "")
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [booking.bookingId, refreshCount])

  async function move() {
    if (!picked) return
    setBusy(true)
    setError("")
    try {
      const response = await fetch("/api/bookings", jsonRequest("POST", { action: "move", bookingId: booking.bookingId, newStart: picked.start }))
      const outcome: MoveOutcome = await response.json()
      if (outcome.ok) {
        await onMoved(outcome.start)
      } else if (outcome.reason === "slot-taken") {
        setError("המועד הזה כבר נתפס. בחרו מועד אחר מהרשימה המעודכנת.")
        setRefreshCount(value => value + 1)
      } else {
        setError(moveFailure[outcome.reason] ?? "לא הצלחנו להעביר את השיעור. נסו שוב בעוד רגע, או כתבו לנו בוואטסאפ.")
        await onReload()
      }
    } catch {
      setError("לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.")
    } finally {
      setBusy(false)
    }
  }

  const days = [...new Set((slots ?? []).map(slot => slot.dateLabel))]
  return <div className="mt-3 grid gap-3 rounded-xl border border-border bg-muted/40 p-3 sm:p-4" role="group" aria-label="בחירת מועד חדש">
    {error && <p className="rounded-lg bg-destructive/10 p-2 text-destructive" role="alert">{error}</p>}
    {loadFailed && <div><p>לא הצלחנו לבדוק מועדים פנויים כרגע.</p><Button type="button" variant="outline" onClick={() => setRefreshCount(value => value + 1)}>לנסות שוב</Button></div>}
    {!slots && !loadFailed && <p className={muted} role="status">בודקים מועדים פנויים…</p>}
    {slots?.length === 0 && <p className={muted}>אין כרגע מועדים פנויים בשבוע הקרוב. כתבו לנו בוואטסאפ ונמצא מועד יחד.</p>}
    {!!slots?.length && <>
      <label className="grid gap-1 font-semibold">יום השיעור
        <select value={day} disabled={busy} onChange={event => { setDay(event.currentTarget.value); setPicked(undefined) }} className="min-h-11 w-full rounded-lg border border-input bg-card px-2 text-base sm:w-fit">
          {days.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">{slots.filter(slot => slot.dateLabel === day).map(slot => <Button
        key={slot.start} type="button" variant={picked?.start === slot.start ? "default" : "outline"} aria-pressed={picked?.start === slot.start}
        aria-label={`${slot.dateLabel} בשעה ${slot.timeLabel}`} disabled={busy} onClick={() => setPicked(slot)}><bdi>{slot.timeLabel}</bdi></Button>)}</div>
    </>}
    <div className="flex flex-wrap gap-2">
      {!!slots?.length && <Button type="button" onClick={move} disabled={!picked || busy}>{busy ? "מעבירים…" : "אישור מועד חדש"}</Button>}
      <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>סגירה</Button>
    </div>
  </div>
}
