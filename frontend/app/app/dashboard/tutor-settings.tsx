"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { AVAILABILITY_TAG } from "../../../../src/lib/availability-tag";
import { waNumber } from "../../../../src/lib/contact";
import { WEEKDAYS, WEEKDAY_NAMES, type TeachingHours, type Weekday } from "../../../../src/lib/teaching-hours";
import type { AvailabilityPreview } from "../../../../src/lib/server/availability-preview";
import type { TutorBookingSettings } from "../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "./dashboard-api";
import { textInput } from "./new-student";
import { staffPanel } from "./staff-ui";

type AvailabilitySource = TutorBookingSettings["availabilitySource"];

type PreviewState = { status: "loading" } | { status: "error" } | { status: "ready"; preview: AvailabilityPreview };

const israelDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" });
const israelWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "short" });
const israelClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Indexed by weekday name, so a Saturday cannot turn into index -1 (it is never offered, but must not break). */
const WEEKDAY_NAME_BY_SHORT: Record<string, string> = {
  Sun: WEEKDAY_NAMES[0], Mon: WEEKDAY_NAMES[1], Tue: WEEKDAY_NAMES[2], Wed: WEEKDAY_NAMES[3], Thu: WEEKDAY_NAMES[4], Fri: WEEKDAY_NAMES[5], Sat: "שבת",
};

/** "ראשון 16:00–20:00, 21:00–22:00": the free ranges, one line per Israel day. */
function rangesByDay(ranges: AvailabilityPreview["ranges"]): string[] {
  const days: { key: string; name: string; times: string[] }[] = [];
  for (const range of ranges) {
    const start = new Date(range.start);
    const key = israelDate.format(start);
    let day = days.find(item => item.key === key);
    if (!day) {
      day = { key, name: WEEKDAY_NAME_BY_SHORT[israelWeekday.format(start)] ?? "", times: [] };
      days.push(day);
    }
    day.times.push(`${israelClock.format(start)}–${israelClock.format(new Date(range.end))}`);
  }
  return days.map(day => `${day.name} ${day.times.join(", ")}`);
}

function previewWarnings(preview: AvailabilityPreview): string[] {
  const warnings: string[] = [];
  if (preview.failedFeeds > 0) warnings.push("לא הצלחנו לקרוא את היומן, אז כרגע אין שעות פנויות");
  else if (preview.low) warnings.push("יש פחות מ-4 שעות פנויות בשבוע הקרוב");
  if (preview.allDayTagged > 0) warnings.push(`${preview.allDayTagged === 1 ? "אירוע אחד" : `${preview.allDayTagged} אירועים`} של "${AVAILABILITY_TAG}" נמשכ${preview.allDayTagged === 1 ? "" : "ים"} כל היום, ולכן לא נספר${preview.allDayTagged === 1 ? "" : "ים"}. צריך שעת התחלה ושעת סיום`);
  if (preview.saturdayTagged > 0) warnings.push(`${preview.saturdayTagged === 1 ? "אירוע אחד" : `${preview.saturdayTagged} אירועים`} של "${AVAILABILITY_TAG}" בשבת לא נספר${preview.saturdayTagged === 1 ? "" : "ים"}, כי לא קובעים שיעורים בשבת`);
  if (preview.nearMiss > 0) warnings.push(`נמצאו ${preview.nearMiss} אירועים שנראים כמו זמינות אבל הכותרת לא מדויקת — בדקו שהכותרת היא "${AVAILABILITY_TAG}"`);
  return warnings;
}

/** Calendar mode: the phrase to put on calendar events, and what families would see. */
function CalendarAvailability({ tutor }: { tutor: TutorBookingSettings }) {
  const [state, setState] = useState<PreviewState>({ status: "loading" });
  const [reload, setReload] = useState(0);
  const [copied, setCopied] = useState("");
  // The preview reads what is saved, so it only means something once the tutor is saved in calendar mode.
  const saved = tutor.availabilitySource === "calendar";

  useEffect(() => {
    if (!saved) return;
    let current = true;
    setState({ status: "loading" });
    dashboardRequest<AvailabilityPreview>(`/api/teachers/${tutor.id}/availability-preview`)
      .then(preview => { if (current) setState({ status: "ready", preview }); })
      .catch(() => { if (current) setState({ status: "error" }); });
    return () => { current = false; };
  }, [saved, tutor.id, reload]);

  async function copyTag() {
    try {
      await navigator.clipboard.writeText(AVAILABILITY_TAG);
      setCopied("הביטוי הועתק.");
    } catch {
      setCopied("לא הצלחנו להעתיק. אפשר לסמן את הביטוי ולהעתיק אותו ידנית.");
    }
  }

  const days = state.status === "ready" ? rangesByDay(state.preview.ranges) : [];
  const warnings = state.status === "ready" ? previewWarnings(state.preview) : [];

  return (
    <div className="grid gap-4 rounded-lg border border-border px-3 py-3">
      <div className="grid gap-2">
        <p>צרו אירוע חוזר שבועי עם השם הזה, ביומן שאליו מחובר הקישור הפרטי:</p>
        <div className="flex flex-wrap items-center gap-2">
          <input readOnly value={AVAILABILITY_TAG} aria-label="שם האירוע ביומן" onFocus={event => event.target.select()} className={`${textInput} max-w-60`} />
          <Button type="button" variant="outline" onClick={copyTag}>העתקה</Button>
        </div>
        {copied && <p role="status" className="text-sm text-muted-foreground">{copied}</p>}
      </div>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>מה משפחות יראו השבוע</strong>
          {saved && <Button type="button" variant="outline" onClick={() => setReload(count => count + 1)}>רענון</Button>}
        </div>
        {!saved ? (
          <p className="text-sm text-muted-foreground">אחרי השמירה נראה כאן אילו שעות פנויות נשארו.</p>
        ) : state.status === "loading" ? (
          <p role="status" className="text-sm text-muted-foreground">בודקים את היומן…</p>
        ) : state.status === "error" ? (
          <p role="alert" className="text-sm text-destructive">לא הצלחנו לטעון את התצוגה. אפשר לשמור בכל זאת, ולנסות שוב אחר כך.</p>
        ) : (
          <>
            {days.length ? (
              <ul className="grid gap-1">{days.map(day => <li key={day}>{day}</li>)}</ul>
            ) : <p>אין שעות פנויות בשבוע הקרוב</p>}
            {warnings.length > 0 && (
              <ul className="grid gap-1 text-sm text-destructive" role="status">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CalendarSettings({ tutor, close }: { tutor: TutorBookingSettings; close: () => void }) {
  const router = useRouter();
  const [replacing, setReplacing] = useState(!tutor.busyCount);
  const [selectedDays, setSelectedDays] = useState(WEEKDAYS.filter(day => tutor.teachingHours[day]));
  const [source, setSource] = useState<AvailabilitySource>(tutor.availabilitySource);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? "").trim();
    // Calendar mode leaves the stored hours alone, so the tutor can switch back to them.
    const teachingHours: TeachingHours = {};
    for (const day of selectedDays) teachingHours[day] = [read(`from-${day}`), read(`to-${day}`)];
    const addresses = read("addresses");
    setBusy(true);
    setError("");
    try {
      await dashboardRequest(`/api/teachers/${tutor.id}`, "PATCH", {
        email: read("email") || null,
        calendarId: read("calendarId") || null,
        availabilitySource: source,
        ...(source === "hours" ? { teachingHours } : {}),
        ...(replacing && (addresses || !tutor.busyCount) ? { busyIcs: addresses } : {}),
      });
      close();
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את ההגדרות. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  function toggleDay(day: Weekday, checked: boolean) {
    setSelectedDays(selected => checked ? [...selected, day] : selected.filter(value => value !== day));
  }

  return (
    <form className="mt-3 grid gap-4 rounded-xl border border-border bg-background p-3 sm:p-4" onSubmit={save}>
      <label className="grid gap-1">כתובת Google להתחברות
        <input name="email" type="email" dir="ltr" defaultValue={tutor.email ?? ""} className={textInput} />
      </label>
      <label className="grid gap-1">יומן השיעורים (מזהה היומן ב-Google)
        <input name="calendarId" dir="ltr" defaultValue={tutor.calendarId ?? ""} className={textInput} />
      </label>
      {replacing ? (
        <label className="grid gap-1">כתובות יומן פרטיות (iCal)
          <textarea name="addresses" dir="ltr" rows={3} className={textInput} />
          <span className="text-sm text-muted-foreground">כתובת אחת בכל שורה. אחרי השמירה הן לא מוצגות שוב.</span>
        </label>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span>{tutor.busyCount} כתובות יומן פרטיות שמורות</span>
          <Button type="button" variant="outline" onClick={() => setReplacing(true)}>החלפה</Button>
        </div>
      )}
      <fieldset className="rounded-lg border border-border px-3">
        <legend className="px-2 font-semibold">מתי אפשר לקבוע שיעורים</legend>
        <div className="flex flex-wrap gap-x-6">
          {([["hours", "שעות הוראה"], ["calendar", "היומן שלי"]] as const).map(([value, label]) => (
            <label key={value} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="availabilitySource" value={value} className="size-5" checked={source === value} onChange={() => setSource(value)} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {source === "calendar" && <CalendarAvailability tutor={tutor} />}
      <fieldset className={source === "calendar" ? "hidden" : "rounded-lg border border-border px-3"}>
        <legend className="px-2 font-semibold">שעות הוראה</legend>
        {WEEKDAYS.map(day => (
          <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-2 last:border-0">
            <label className="flex min-h-11 min-w-20 items-center gap-2">
              <input type="checkbox" className="size-5" checked={selectedDays.includes(day)} onChange={event => toggleDay(day, event.target.checked)} />
              {WEEKDAY_NAMES[day]}
            </label>
            <div className={selectedDays.includes(day) ? "flex flex-wrap gap-2" : "hidden"}>
              <input type="time" name={`from-${day}`} dir="ltr" className="min-h-11 rounded-lg border border-input px-2" aria-label={`${WEEKDAY_NAMES[day]} משעה`} defaultValue={tutor.teachingHours[day]?.[0] ?? "08:00"} />
              <input type="time" name={`to-${day}`} dir="ltr" className="min-h-11 rounded-lg border border-input px-2" aria-label={`${WEEKDAY_NAMES[day]} עד שעה`} defaultValue={tutor.teachingHours[day]?.[1] ?? "16:00"} />
            </div>
          </div>
        ))}
      </fieldset>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "שומרים…" : "שמירה"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>ביטול</Button>
      </div>
    </form>
  );
}

const missing = { calendar: "אין יומן שיעורים", busy: "אין כתובת יומן פרטית" };

function TutorRow({ tutor, owner, googleReady }: { tutor: TutorBookingSettings; owner: boolean; googleReady: boolean }) {
  const [editing, setEditing] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [showLink, setShowLink] = useState(false);
  const whatsAppTarget = waNumber(tutor.phone ?? "");
  const invitation = `היי ${tutor.name}, זה הקישור לחיבור חדר ה-Meet שלך לאתר מאה בקליק. לוקח דקה, פעם אחת: ${link}`;

  async function mint() {
    setBusy(true);
    setMessage("");
    try {
      const result = await dashboardRequest<{ link: string }>(`/api/teachers/${tutor.id}/setup-link`, "POST");
      setLink(result.link);
      setShowLink(false);
    } catch (problem) {
      setMessage(problem instanceof Error ? problem.message : "לא הצלחנו להכין קישור. נסו שוב.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(invitation);
      setMessage("ההודעה עם הקישור הועתקה.");
    } catch {
      setShowLink(true);
      setMessage("לא הצלחנו להעתיק. הקישור מופיע למטה, ואפשר להעתיק אותו ידנית.");
    }
  }

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <strong>{tutor.name}</strong>
          <p className="text-sm text-muted-foreground">
            {tutor.missing.length ? `עוד אי אפשר לקבוע שיעורים: ${tutor.missing.map(item => missing[item]).join(", ")}` : "אפשר לקבוע שיעורים"}
          </p>
          {tutor.meetUrl ? (
            <a href={tutor.meetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">פתיחת חדר Meet</a>
          ) : <p className="text-sm text-muted-foreground">אין חדר Meet</p>}
          {tutor.account && <p className="text-sm text-muted-foreground">חשבון Google מחובר <bdi dir="ltr">{tutor.account}</bdi></p>}
        </div>
        {owner && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(value => !value)} aria-expanded={editing}>הגדרות הזמנה</Button>
            {googleReady && (link ? (
              <>
                <a href={`https://wa.me/${whatsAppTarget}?text=${encodeURIComponent(invitation)}`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>שליחה בוואטסאפ</a>
                <Button type="button" variant="outline" onClick={copy}>העתקה</Button>
              </>
            ) : <Button type="button" variant="outline" disabled={busy} onClick={mint}>{busy ? "מכינים…" : "שליחת קישור הגדרה"}</Button>)}
          </div>
        )}
      </div>
      {message && <p role="status" className="mt-2">{message}</p>}
      {showLink && <input className={textInput} dir="ltr" aria-label="קישור הגדרה" value={link} readOnly onFocus={event => event.target.select()} />}
      {editing && <CalendarSettings tutor={tutor} close={() => setEditing(false)} />}
    </li>
  );
}

export function TutorSettings({ tutors, owner, googleReady }: { tutors: TutorBookingSettings[]; owner: boolean; googleReady: boolean }) {
  return (
    <details className={staffPanel}>
      <summary className="min-h-11 cursor-pointer py-2 text-lg font-bold">מורים ויומנים</summary>
      {owner && !googleReady && <p className="text-sm text-muted-foreground">החיבור ל־Google עוד לא הוגדר בשרת. אחרי ההגדרה אפשר יהיה לשלוח למורים קישורי הגדרה.</p>}
      <ul className="divide-y divide-border">
        {tutors.map(tutor => <TutorRow key={tutor.id} tutor={tutor} owner={owner} googleReady={googleReady} />)}
      </ul>
    </details>
  );
}
