"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { Color } from "@/lib/tree/colors";
import type { ReportFieldError } from "@/lib/server/reports/file";
import type { ReportFormView, ReportTopic } from "@/lib/server/reports/view";
import { fieldClass } from "../../../(auth)/auth-card";

type Mark = "yellow" | "red" | "green";
type Code = ReportFieldError | "not-found" | "forbidden" | "cancelled" | "not-started" | "already" | "other";

const MESSAGES: Record<Code, string> = {
  "pdf-missing": "חסר הקובץ מ־Notability.",
  "pdf-type": "הקובץ הזה לא PDF. ייצאו מ־Notability כ־PDF ונסו שוב.",
  "pdf-size": "הקובץ גדול מ־40 MB. ייצאו אותו שוב באיכות נמוכה יותר.",
  note: "ההערה ארוכה מ־1000 תווים. קצרו אותה.",
  marks: "אחד הנושאים לא שייך לכיתה של התלמיד/ה. רעננו את הדף ונסו שוב.",
  already: "הדיווח על השיעור הזה כבר נשמר. רעננו את הדף.",
  "not-started": "אפשר לדווח רק אחרי שהשיעור התחיל.",
  cancelled: "השיעור הזה בוטל, אז אין מה לדווח.",
  "not-found": "לא הצלחנו לשמור את הדיווח. הקובץ והסימונים עדיין כאן, נסו שוב.",
  forbidden: "לא הצלחנו לשמור את הדיווח. הקובץ והסימונים עדיין כאן, נסו שוב.",
  other: "לא הצלחנו לשמור את הדיווח. הקובץ והסימונים עדיין כאן, נסו שוב.",
};

const MARKS: { color: Mark; label: string; on: string }[] = [
  { color: "yellow", label: "נלמד", on: "border-yellow-500 bg-yellow-300 text-black" },
  { color: "red", label: "קשה", on: "border-red-700 bg-red-700 text-white" },
  { color: "green", label: "הובן", on: "border-green-700 bg-green-700 text-white" },
];

/** No tree color tokens exist yet (plan 6 brings the tree view); these follow the tree's five colors. */
const DOT: Record<Color, string> = {
  gray: "bg-zinc-400", white: "border border-input bg-white", yellow: "bg-yellow-300", red: "bg-red-700", green: "bg-green-700",
};
const COLOR_NAME: Record<Color, string> = { gray: "אפור", white: "לבן", yellow: "צהוב", red: "אדום", green: "ירוק" };

function Dot({ color }: { color: Color }) {
  return (
    <span className="inline-flex items-center">
      <span aria-hidden className={`inline-block size-3 shrink-0 rounded-full ${DOT[color]}`} />
      <span className="sr-only">{COLOR_NAME[color]}</span>
    </span>
  );
}

function Toggles({ node, name, current, marked, onMark }: {
  node: string; name: string; current: Color; marked: Mark | undefined; onMark: (node: string, color: Mark | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
        <Dot color={marked ?? current} />
        <span>{name}</span>
      </span>
      <span className="flex flex-wrap gap-1" role="group" aria-label={name}>
        {MARKS.map(m => (
          <Button key={m.color} type="button" size="sm" variant="outline" aria-pressed={marked === m.color}
            className={marked === m.color ? m.on : ""} onClick={() => onMark(node, marked === m.color ? null : m.color)}>
            {m.label}
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" disabled={!marked} onClick={() => onMark(node, null)}>ניקוי</Button>
      </span>
    </div>
  );
}

function TopicBlock({ topic, open, marks, onMark }: { topic: ReportTopic; open: boolean; marks: Record<string, Mark>; onMark: (node: string, color: Mark | null) => void }) {
  return (
    <li className="py-1">
      <Toggles node={topic.key} name={`${topic.emoji} ${topic.title}`} current={topic.color} marked={marks[topic.key]} onMark={onMark} />
      <details open={open} className="ps-5">
        <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">יכולות</summary>
        {topic.skills.map(s => (
          <Toggles key={s.key} node={s.key} name={s.title} current={s.color} marked={marks[s.key]} onMark={onMark} />
        ))}
      </details>
    </li>
  );
}

export function ReportForm({ view }: { view: ReportFormView }) {
  const router = useRouter();
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [errors, setErrors] = useState<Code[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const onMark = (node: string, color: Mark | null) => setMarks(prev => {
    const next = { ...prev };
    if (color) next[node] = color;
    else delete next[node];
    return next;
  });

  // The booking's topic comes first, open; its strand leads.
  const strands = view.strands
    .map(s => ({ ...s, topics: [...s.topics].sort((a, b) => Number(b.key === view.preselect) - Number(a.key === view.preselect)) }))
    .sort((a, b) => Number(b.topics.some(t => t.key === view.preselect)) - Number(a.topics.some(t => t.key === view.preselect)));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSending(true);
    setErrors([]);
    setMessage(null);
    const body = new FormData(e.currentTarget);
    body.set("marks", JSON.stringify(Object.entries(marks).map(([node, color]) => ({ node, color }))));
    try {
      const res = await fetch(`/tutor/report/${view.bookingId}/submit`, { method: "POST", body });
      const result = (await res.json().catch(() => null)) as { kind?: string; errors?: Code[]; code?: Code } | null;
      if (res.ok && result?.kind === "filed") {
        router.refresh();
        return;
      }
      if (res.status === 413) setErrors(["pdf-size"]);
      else if (result?.kind === "invalid" && result.errors?.length) setErrors(result.errors.filter(c => Object.hasOwn(MESSAGES, c)));
      else setMessage(MESSAGES[result?.kind === "refused" && result.code && Object.hasOwn(MESSAGES, result.code) ? result.code : "other"]);
    } catch {
      setMessage(MESSAGES.other);
    } finally {
      setSending(false);
    }
  }

  const fieldError = (codes: Code[], id: string) => {
    const shown = errors.filter(c => codes.includes(c));
    return shown.length ? <p id={id} className="mt-1 text-sm text-destructive">{shown.map(c => MESSAGES[c]).join(" ")}</p> : null;
  };
  const pdfError = errors.some(c => c.startsWith("pdf-"));

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <div>
        <label htmlFor="pdf" className="block font-semibold">הדף מ־Notability (PDF)</label>
        <p id="pdf-hint" className="text-sm text-muted-foreground">עד 40 MB</p>
        <input id="pdf" name="pdf" type="file" accept="application/pdf" required aria-invalid={pdfError || undefined}
          aria-describedby={pdfError ? "pdf-hint pdf-error" : "pdf-hint"} className={`${fieldClass} py-2`} />
        {fieldError(["pdf-missing", "pdf-type", "pdf-size"], "pdf-error")}
      </div>

      <fieldset>
        <legend className="font-semibold">מה עשינו בשיעור</legend>
        <p className="text-sm text-muted-foreground">סמנו רק את הנושאים שעבדתם עליהם.</p>
        {fieldError(["marks"], "marks-error")}
        {strands.map(s => (
          <div key={s.title} className="mt-4">
            <h2 className="text-lg font-bold">{s.title}</h2>
            <ul className="divide-y divide-border">
              {s.topics.map(t => <TopicBlock key={t.key} topic={t} open={t.key === view.preselect} marks={marks} onMark={onMark} />)}
            </ul>
          </div>
        ))}
      </fieldset>

      <div>
        <label htmlFor="note" className="block font-semibold">הערה קצרה (לא חובה)</label>
        <p id="note-hint" className="text-sm text-muted-foreground">המשפחה תראה אותה בדף האישי, והיא תיכנס לפרומפט של השיעור הבא.</p>
        <textarea id="note" name="note" maxLength={1000} rows={4} aria-describedby="note-hint" aria-invalid={errors.includes("note") || undefined}
          className="mt-1 w-full border border-input bg-background p-3" />
        {fieldError(["note"], "note-error")}
      </div>

      {message && <p role="alert" className="text-destructive">{message}</p>}
      <Button size="lg" className="w-full" type="submit" disabled={sending}>{sending ? "שומרים את הדיווח…" : "שמירת הדיווח"}</Button>
    </form>
  );
}
