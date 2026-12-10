"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { waNumber } from "../../../../src/lib/contact";
import { WEEKDAYS, WEEKDAY_NAMES, type TeachingHours, type Weekday } from "../../../../src/lib/teaching-hours";
import type { TutorBookingSettings } from "../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "./dashboard-api";
import { textInput } from "./new-student";
import { staffPanel } from "./staff-ui";

function CalendarSettings({ tutor, close }: { tutor: TutorBookingSettings; close: () => void }) {
  const router = useRouter();
  const [replacing, setReplacing] = useState(!tutor.busyCount);
  const [selectedDays, setSelectedDays] = useState(WEEKDAYS.filter(day => tutor.teachingHours[day]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? "").trim();
    const teachingHours: TeachingHours = {};
    for (const day of selectedDays) teachingHours[day] = [read(`from-${day}`), read(`to-${day}`)];
    const addresses = read("addresses");
    setBusy(true);
    setError("");
    try {
      await dashboardRequest(`/api/teachers/${tutor.id}`, "PATCH", {
        email: read("email") || null,
        calendarId: read("calendarId") || null,
        teachingHours,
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
