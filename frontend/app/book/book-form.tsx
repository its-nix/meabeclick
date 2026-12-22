"use client";

import { CalendarCheck, CalendarDays, CalendarPlus, Clock3, MapPin, Paperclip, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BookingTopicGroup } from "@/lib/tree/topics";
import { fieldClass } from "../(auth)/auth-card";
import { FIELD_COPY, RESULT_COPY, notSavedCopy } from "./copy";

type StudentOption = { id: number; name: string; firstName: string; lastName: string; grade: number; levels: number[] };
export type Prefill = { email: string; phone: string; students: StudentOption[]; selected: number | null };
type SlotOption = { start: string; end: string; dateLabel: string; timeLabel: string };
type Errors = Partial<Record<string, keyof typeof FIELD_COPY>>;
type Times = { tutors: { id: number; name: string }[]; tutor: number | null; slots: SlotOption[] };

const GRADES = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט", "י", "יא", "יב"];
const LEVELS = [["3", "3 יח״ל"], ["4", "4 יח״ל"], ["5", "5 יח״ל"], ["unsure", "עוד לא בטוחים"]] as const;
const legend = "mb-1.5 flex items-center gap-2 font-semibold";
/** A radio drawn as a pill: the input stays in the page for the keyboard and screen readers. */
const pill = "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl border border-input px-3 py-1 text-center leading-tight has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring";
const chipDay = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", weekday: "short", day: "numeric", month: "numeric" });
/** Errors that belong to the first step; any of them sends the family back there. */
const TIME_FIELDS = ["minutes", "start", "forStudent"];

function FieldError({ code, id }: { code?: keyof typeof FIELD_COPY; id: string }) {
  return code ? <p id={id} className="mt-1 text-sm text-destructive">{FIELD_COPY[code]}</p> : null;
}

export function BookForm(props: {
  plans: { minutes: number; label: string; detail: string; recommended: boolean }[];
  modes: { value: string; label: string }[];
  topics: Record<string, BookingTopicGroup[]>;
  prefill: Prefill | null;
  accept: string;
}) {
  const { prefill } = props;
  const initial = prefill?.students.find(s => s.id === prefill.selected) ?? prefill?.students[0] ?? null;
  const [minutes, setMinutes] = useState(String(props.plans.find(p => p.recommended)?.minutes ?? props.plans[0].minutes));
  const [times, setTimes] = useState<Times | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [tutor, setTutor] = useState<number | null>(null);
  const [day, setDay] = useState("");
  const [start, setStart] = useState("");
  const [step, setStep] = useState<1 | 2>(1);
  const [forStudent, setForStudent] = useState<string>(initial ? String(initial.id) : "new");
  const chosen = prefill?.students.find(s => String(s.id) === forStudent) ?? null;
  const [grade, setGrade] = useState(chosen ? String(chosen.grade) : "");
  const [level, setLevel] = useState(chosen && chosen.levels.length ? (chosen.levels.length === 1 ? String(chosen.levels[0]) : "unsure") : "");
  const [topic, setTopic] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState<{ text: string; note?: string; done: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const request = useRef(0);
  const loadSlots = useCallback(async (m: string, t: number | null, who: string) => {
    const mine = ++request.current; // only the latest answer counts
    setTimes(null);
    setSlotsFailed(false);
    try {
      const res = await fetch(`/book/slots?minutes=${m}&student=${who}${t === null ? "" : `&tutor=${t}`}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const answer = (await res.json()) as Times;
      if (mine === request.current) setTimes(answer);
    } catch {
      if (mine === request.current) setSlotsFailed(true);
    }
  }, []);
  useEffect(() => { void loadSlots(minutes, tutor, forStudent); }, [minutes, tutor, forStudent, loadSlots]);

  /** Drops the chosen time and reads the calendars again. */
  const reload = () => { setStart(""); setStep(1); void loadSlots(minutes, tutor, forStudent); };

  const pickStudent = (value: string) => {
    setForStudent(value);
    setTutor(null);
    setStart("");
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
        if (TIME_FIELDS.some(k => body.errors![k])) setStep(1);
        if (body.errors.files) setMessage({ text: RESULT_COPY.files, done: false });
      } else if (body?.kind === "booked" || body?.kind === "held") {
        const lost = body.notSaved ?? [];
        setMessage({ text: RESULT_COPY[body.kind], note: lost.length ? notSavedCopy(lost) : undefined, done: true });
      } else if (body?.kind === "taken") {
        setMessage({ text: RESULT_COPY.taken, done: false });
        reload();
      } else if (body?.kind === "refused" && body.code && body.code in RESULT_COPY) {
        setMessage({ text: RESULT_COPY[body.code as keyof typeof RESULT_COPY], done: false });
        if (body.code === "not-offered" || body.code === "other-tutor") reload();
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
  const byDay = (times?.slots ?? []).reduce<Map<string, SlotOption[]>>((m, s) => m.set(s.dateLabel, [...(m.get(s.dateLabel) ?? []), s]), new Map());
  const days = [...byDay.keys()];
  const shownDay = byDay.has(day) ? day : days[0] ?? "";
  const picked = times?.slots.find(s => s.start === start) ?? null;
  const tutorName = times?.tutors.find(t => t.id === times.tutor)?.name ?? "";
  const plan = props.plans.find(p => String(p.minutes) === minutes)!;

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4" noValidate>
      {message && <p role="alert" className="text-destructive">{message.text}</p>}
      {start && <input type="hidden" name="start" value={start} />}
      {times?.tutor != null && <input type="hidden" name="tutor" value={times.tutor} />}

      <div className="space-y-4" hidden={step !== 1}>
        {prefill && prefill.students.length > 0 && (
          <fieldset>
            <legend className={legend}>בשביל מי השיעור</legend>
            <div className="flex flex-wrap gap-2">
              {[...prefill.students.map(s => ({ value: String(s.id), label: s.name })), { value: "new", label: "תלמיד חדש" }].map(o => (
                <label key={o.value} className={pill}>
                  <input type="radio" name="forStudent" value={o.value} className="sr-only" checked={forStudent === o.value} onChange={() => pickStudent(o.value)} />
                  {o.label}
                </label>
              ))}
            </div>
            <FieldError code={err("forStudent")} id="forStudent-error" />
          </fieldset>
        )}

        {times && times.tutors.length > 0 && (
          <fieldset>
            <legend className={legend}><UserRound size={17} aria-hidden="true" className="text-primary" />עם מי לומדים</legend>
            <div className="grid grid-cols-2 gap-2">
              {times.tutors.map(t => (
                <label key={t.id} className={pill}>
                  <input type="radio" name="tutorChoice" className="sr-only" checked={times.tutor === t.id} onChange={() => { setTutor(t.id); setStart(""); }} />
                  {t.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset>
          <legend className={legend}><Clock3 size={17} aria-hidden="true" className="text-primary" />אורך השיעור</legend>
          <div className="grid grid-cols-3 gap-2">
            {props.plans.map(p => (
              <label key={p.minutes} className={pill}>
                <input type="radio" name="minutes" value={p.minutes} className="sr-only" checked={minutes === String(p.minutes)} onChange={() => { setMinutes(String(p.minutes)); setStart(""); }} />
                <span className="font-semibold">{p.label}</span>
                <span className="text-xs">{p.detail}</span>
              </label>
            ))}
          </div>
          <FieldError code={err("minutes")} id="minutes-error" />
        </fieldset>

        <fieldset>
          <legend className={legend}><CalendarDays size={17} aria-hidden="true" className="text-primary" />מתי</legend>
          {slotsFailed ? <p role="alert">לא הצלחנו לבדוק את השעות הפנויות. רעננו את הדף, או כתבו לנו בוואטסאפ.</p>
            : times === null ? <p role="status">בודקים שעות פנויות…</p>
            : days.length === 0 ? <p>אין כרגע שעות פנויות בשבוע הקרוב. כתבו לנו בוואטסאפ ונמצא זמן.</p>
            : (
              <>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {days.map(d => (
                    <button key={d} type="button" aria-pressed={d === shownDay} aria-label={d} onClick={() => { setDay(d); setStart(""); }}
                      className="min-h-11 rounded-full border border-input px-2 text-sm font-semibold aria-pressed:border-primary aria-pressed:bg-secondary">
                      {chipDay.format(new Date(byDay.get(d)![0].start))}
                    </button>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {(byDay.get(shownDay) ?? []).map(s => (
                    <label key={s.start} className={pill}>
                      <input type="radio" name="slotChoice" className="sr-only" checked={start === s.start} onChange={() => setStart(s.start)} />
                      <bdi>{s.timeLabel}</bdi>
                    </label>
                  ))}
                </div>
              </>
            )}
          <FieldError code={err("start")} id="start-error" />
        </fieldset>

        <Button size="lg" className="w-full" type="button" disabled={!picked} onClick={() => { setStep(2); setMessage(null); }}>המשך</Button>
      </div>

      <div className="space-y-3" hidden={step !== 2}>
        {picked && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-secondary px-3 py-2">
            <p className="font-semibold">{picked.dateLabel} · <bdi>{picked.timeLabel}</bdi> · {plan.label} · {tutorName}</p>
            <Button size="sm" variant="outline" type="button" disabled={sending} onClick={() => setStep(1)}>שינוי</Button>
          </div>
        )}

        {chosen ? (
          <>
            <input type="hidden" name="firstName" value={chosen.firstName} />
            <input type="hidden" name="lastName" value={chosen.lastName} />
          </>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {([["firstName", "שם פרטי", "given-name"], ["lastName", "שם משפחה", "family-name"]] as const).map(([name, label, ac]) => (
              <div key={name}>
                <label htmlFor={`book-${name}`} className="block font-semibold">{label}</label>
                <input id={`book-${name}`} name={name} autoComplete={ac} maxLength={60} className={fieldClass} {...invalid(name)} />
                <FieldError code={err(name)} id={`${name}-error`} />
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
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
          <div className={g >= 10 ? "col-span-2" : ""}>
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
          </div>
        </div>

        {topic === "other" && (
          <div>
            <label htmlFor="book-topicOther" className="block font-semibold">איזה נושא?</label>
            <input id="book-topicOther" name="topicOther" maxLength={100} className={fieldClass} {...invalid("topicOther")} />
            <FieldError code={err("topicOther")} id="topicOther-error" />
          </div>
        )}

        <fieldset>
          <legend className={legend}><MapPin size={17} aria-hidden="true" className="text-primary" />איפה</legend>
          <div className="grid grid-cols-2 gap-2">
            {props.modes.map(m => (
              <label key={m.value} className={pill}>
                <input type="radio" name="mode" value={m.value} className="sr-only" {...invalid("mode")} />
                {m.label}
              </label>
            ))}
          </div>
          <FieldError code={err("mode")} id="mode-error" />
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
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
        </div>

        <details open={!!(err("studentEmail") || err("note") || err("files")) || undefined} className="rounded-xl border border-input px-3">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold"><Paperclip size={17} aria-hidden="true" className="text-primary" />קבצים, הערה ומייל לתלמיד (לא חובה)</summary>
          <div className="space-y-3 pb-3">
            <div>
              <label htmlFor="book-file" className="block font-semibold">קבצים מהשיעורים או משיעורי הבית</label>
              <input id="book-file" name="file" type="file" multiple accept={props.accept} className="mt-1 block w-full" {...invalid("files")} />
            </div>
            <div>
              <label htmlFor="book-note" className="block font-semibold">מה תרצו שנעבור עליו?</label>
              <textarea id="book-note" name="note" rows={2} maxLength={1000} className={`${fieldClass} py-2`} {...invalid("note")} />
              <FieldError code={err("note")} id="note-error" />
            </div>
            <div>
              <label htmlFor="book-studentEmail" className="block font-semibold">המייל של התלמיד</label>
              <input id="book-studentEmail" name="studentEmail" type="email" dir="ltr" className={fieldClass} {...invalid("studentEmail")} />
              <FieldError code={err("studentEmail")} id="studentEmail-error" />
            </div>
          </div>
        </details>

        <Button size="lg" className="w-full" type="submit" disabled={sending || !picked}>{sending ? "קובעים את השיעור…" : <><CalendarPlus aria-hidden="true" />קביעת השיעור</>}</Button>
      </div>
    </form>
  );
}
