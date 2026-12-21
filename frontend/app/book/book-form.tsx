"use client";

import { CalendarCheck, CalendarDays, CalendarPlus, Clock3, MapPin, Paperclip } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BookingTopicGroup } from "@/lib/tree/topics";
import { fieldClass } from "../(auth)/auth-card";
import { FIELD_COPY, RESULT_COPY, notSavedCopy } from "./copy";

type StudentOption = { id: number; name: string; firstName: string; lastName: string; grade: number; levels: number[] };
export type Prefill = { email: string; phone: string; students: StudentOption[]; selected: number | null };
type SlotOption = { start: string; end: string; dateLabel: string; timeLabel: string };
type Errors = Partial<Record<string, keyof typeof FIELD_COPY>>;

const GRADES = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט", "י", "יא", "יב"];
const LEVELS = [["3", "3 יח״ל"], ["4", "4 יח״ל"], ["5", "5 יח״ל"], ["unsure", "עוד לא בטוחים"]] as const;
const legend = "mb-2 flex items-center gap-2 font-semibold";

function FieldError({ code, id }: { code?: keyof typeof FIELD_COPY; id: string }) {
  return code ? <p id={id} className="mt-1 text-sm text-destructive">{FIELD_COPY[code]}</p> : null;
}

export function BookForm(props: {
  plans: { minutes: number; label: string; recommended: boolean }[];
  modes: { value: string; label: string }[];
  topics: Record<string, BookingTopicGroup[]>;
  prefill: Prefill | null;
  accept: string;
}) {
  const { prefill } = props;
  const initial = prefill?.students.find(s => s.id === prefill.selected) ?? prefill?.students[0] ?? null;
  const [minutes, setMinutes] = useState(String(props.plans.find(p => p.recommended)?.minutes ?? props.plans[0].minutes));
  const [slots, setSlots] = useState<SlotOption[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [forStudent, setForStudent] = useState<string>(initial ? String(initial.id) : "new");
  const chosen = prefill?.students.find(s => String(s.id) === forStudent) ?? null;
  const [grade, setGrade] = useState(chosen ? String(chosen.grade) : "");
  const [level, setLevel] = useState(chosen && chosen.levels.length ? (chosen.levels.length === 1 ? String(chosen.levels[0]) : "unsure") : "");
  const [topic, setTopic] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState<{ text: string; note?: string; done: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const loadSlots = useCallback(async (m: string) => {
    setSlots(null);
    setSlotsFailed(false);
    try {
      const res = await fetch(`/book/slots?minutes=${m}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setSlots(((await res.json()) as { slots: SlotOption[] }).slots);
    } catch {
      setSlotsFailed(true);
    }
  }, []);
  useEffect(() => { void loadSlots(minutes); }, [minutes, loadSlots]);

  const pickStudent = (value: string) => {
    setForStudent(value);
    const s = prefill?.students.find(x => String(x.id) === value);
    if (s) {
      setGrade(String(s.grade));
      setLevel(s.levels.length ? (s.levels.length === 1 ? String(s.levels[0]) : "unsure") : "");
    }
  };

  const g = Number(grade);
  const scope = g >= 10 ? (level ? `${g}:${level}` : null) : g >= 1 ? String(g) : null;
  const topicGroups = scope ? props.topics[scope] ?? [] : [];

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSending(true);
    setMessage(null);
    setErrors({});
    try {
      const res = await fetch("/book/submit", { method: "POST", body: new FormData(e.currentTarget) });
      const body = (await res.json().catch(() => null)) as { kind?: string; code?: string; errors?: Errors; notSaved?: string[] } | null;
      if (res.status === 413) {
        setMessage({ text: RESULT_COPY.files, done: false });
      } else if (res.status === 400 && body?.errors) {
        setErrors(body.errors);
        if (body.errors.files) setMessage({ text: RESULT_COPY.files, done: false });
      } else if (body?.kind === "booked" || body?.kind === "held") {
        const lost = body.notSaved ?? [];
        setMessage({ text: RESULT_COPY[body.kind], note: lost.length ? notSavedCopy(lost) : undefined, done: true });
      } else if (body?.kind === "taken") {
        setMessage({ text: RESULT_COPY.taken, done: false });
        void loadSlots(minutes);
      } else if (body?.kind === "refused" && body.code && body.code in RESULT_COPY) {
        setMessage({ text: RESULT_COPY[body.code as keyof typeof RESULT_COPY], done: false });
        if (body.code === "not-offered") void loadSlots(minutes);
      } else {
        setMessage({ text: RESULT_COPY.network, done: false });
      }
    } catch {
      setMessage({ text: RESULT_COPY.network, done: false });
    } finally {
      setSending(false);
    }
  }

  if (message?.done) {
    return (
      <div role="status">
        <CalendarCheck aria-hidden="true" className="mb-2 size-7 text-primary" />
        <p className="text-lg font-semibold">{message.text}</p>
        {message.note && <p className="mt-2">{message.note}</p>}
      </div>
    );
  }

  const err = (k: string) => errors[k];
  const invalid = (k: string) => (err(k) ? { "aria-invalid": true, "aria-describedby": `${k}-error` } : {});
  const byDay = (slots ?? []).reduce<Map<string, SlotOption[]>>((m, s) => m.set(s.dateLabel, [...(m.get(s.dateLabel) ?? []), s]), new Map());

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-6" noValidate>
      {message && <p role="alert" className="text-destructive">{message.text}</p>}

      <fieldset>
        <legend className={legend}><Clock3 size={17} aria-hidden="true" className="text-primary" />אורך השיעור</legend>
        <div className="space-y-2">
          {props.plans.map(p => (
            <label key={p.minutes} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="minutes" value={p.minutes} checked={minutes === String(p.minutes)} onChange={() => setMinutes(String(p.minutes))} />
              {p.label}
            </label>
          ))}
        </div>
        <FieldError code={err("minutes")} id="minutes-error" />
      </fieldset>

      <fieldset>
        <legend className={legend}><CalendarDays size={17} aria-hidden="true" className="text-primary" />מתי</legend>
        {slotsFailed ? <p role="alert">לא הצלחנו לבדוק את השעות הפנויות. רעננו את הדף, או כתבו לנו בוואטסאפ.</p>
          : slots === null ? <p role="status">בודקים שעות פנויות…</p>
          : slots.length === 0 ? <p>אין כרגע שעות פנויות בשבוע הקרוב. כתבו לנו בוואטסאפ ונמצא זמן.</p>
          : [...byDay].map(([day, list]) => (
            <div key={day} className="mb-3">
              <p className="mb-1 text-sm font-semibold">{day}</p>
              <div className="flex flex-wrap gap-2">
                {list.map(s => (
                  <label key={s.start} className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-input px-3">
                    <input type="radio" name="start" value={s.start} {...invalid("start")} />
                    <bdi>{s.timeLabel}</bdi>
                  </label>
                ))}
              </div>
            </div>
          ))}
        <FieldError code={err("start")} id="start-error" />
      </fieldset>

      {prefill && prefill.students.length > 0 && (
        <fieldset>
          <legend className={legend}>בשביל מי השיעור</legend>
          {prefill.students.map(s => (
            <label key={s.id} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="forStudent" value={s.id} checked={forStudent === String(s.id)} onChange={() => pickStudent(String(s.id))} />
              {s.name}
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="forStudent" value="new" checked={forStudent === "new"} onChange={() => pickStudent("new")} />
            תלמיד חדש
          </label>
          <FieldError code={err("forStudent")} id="forStudent-error" />
        </fieldset>
      )}

      {chosen ? (
        <>
          <input type="hidden" name="firstName" value={chosen.firstName} />
          <input type="hidden" name="lastName" value={chosen.lastName} />
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {([["firstName", "שם פרטי", "given-name"], ["lastName", "שם משפחה", "family-name"]] as const).map(([name, label, ac]) => (
            <div key={name}>
              <label htmlFor={`book-${name}`} className="block font-semibold">{label}</label>
              <input id={`book-${name}`} name={name} autoComplete={ac} maxLength={60} className={fieldClass} {...invalid(name)} />
              <FieldError code={err(name)} id={`${name}-error`} />
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="book-grade" className="block font-semibold">כיתה</label>
          <select id="book-grade" name="grade" value={grade} onChange={e => { setGrade(e.target.value); setTopic(""); }} className={fieldClass} {...invalid("grade")}>
            <option value="" />
            {GRADES.map((letter, i) => <option key={letter} value={i + 1}>{letter}</option>)}
          </select>
          <FieldError code={err("grade")} id="grade-error" />
        </div>
        {g >= 10 && (
          <div>
            <label htmlFor="book-level" className="block font-semibold">רמת בגרות</label>
            <select id="book-level" name="level" value={level} onChange={e => { setLevel(e.target.value); setTopic(""); }} className={fieldClass} {...invalid("levels")}>
              <option value="" />
              {LEVELS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            <FieldError code={err("levels")} id="levels-error" />
          </div>
        )}
      </div>

      <div>
        <label htmlFor="book-topic" className="block font-semibold">במה נעבוד</label>
        <select id="book-topic" name="topic" value={topic} onChange={e => setTopic(e.target.value)} className={fieldClass} {...invalid("topicKey")}>
          <option value="" />
          {topicGroups.map(group => (
            <optgroup key={group.strand} label={group.title}>
              {group.topics.map(t => <option key={t.key} value={t.key}>{`${t.emoji} ${t.title}`}</option>)}
            </optgroup>
          ))}
          <option value="other">נושא אחר</option>
        </select>
        <FieldError code={err("topicKey")} id="topicKey-error" />
        {topic === "other" && (
          <div className="mt-3">
            <label htmlFor="book-topicOther" className="block font-semibold">איזה נושא?</label>
            <input id="book-topicOther" name="topicOther" maxLength={100} className={fieldClass} {...invalid("topicOther")} />
            <FieldError code={err("topicOther")} id="topicOther-error" />
          </div>
        )}
      </div>

      <fieldset>
        <legend className={legend}><MapPin size={17} aria-hidden="true" className="text-primary" />איפה</legend>
        {props.modes.map(m => (
          <label key={m.value} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="mode" value={m.value} {...invalid("mode")} />
            {m.label}
          </label>
        ))}
        <FieldError code={err("mode")} id="mode-error" />
      </fieldset>

      <div className="grid gap-4">
        <div>
          <label htmlFor="book-email" className="block font-semibold">המייל שלכם</label>
          <input id="book-email" name="email" type="email" autoComplete="email" dir="ltr" defaultValue={prefill?.email ?? ""} className={fieldClass} {...invalid("email")} />
          <FieldError code={err("email")} id="email-error" />
        </div>
        <div>
          <label htmlFor="book-phone" className="block font-semibold">טלפון לוואטסאפ</label>
          <input id="book-phone" name="phone" type="tel" autoComplete="tel" dir="ltr" defaultValue={prefill?.phone ?? ""} className={fieldClass} {...invalid("phone")} />
          <FieldError code={err("phone")} id="phone-error" />
        </div>
        <div>
          <label htmlFor="book-studentEmail" className="block font-semibold">המייל של התלמיד (לא חובה)</label>
          <input id="book-studentEmail" name="studentEmail" type="email" dir="ltr" className={fieldClass} {...invalid("studentEmail")} />
          <FieldError code={err("studentEmail")} id="studentEmail-error" />
        </div>
      </div>

      <div>
        <label htmlFor="book-file" className="flex items-center gap-2 font-semibold"><Paperclip size={17} aria-hidden="true" className="text-primary" />קבצים מהשיעורים או משיעורי הבית (לא חובה)</label>
        <input id="book-file" name="file" type="file" multiple accept={props.accept} className="mt-1 block w-full" {...invalid("files")} />
      </div>

      <div>
        <label htmlFor="book-note" className="block font-semibold">מה תרצו שנעבור עליו? (לא חובה)</label>
        <textarea id="book-note" name="note" rows={3} maxLength={1000} className={`${fieldClass} py-2`} {...invalid("note")} />
        <FieldError code={err("note")} id="note-error" />
      </div>

      <Button size="lg" className="w-full" type="submit" disabled={sending}>{sending ? "קובעים את השיעור…" : <><CalendarPlus aria-hidden="true" />קביעת השיעור</>}</Button>
    </form>
  );
}
