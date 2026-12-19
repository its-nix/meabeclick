"use client";

import { useState } from "react";
import { FileText, Save } from "lucide-react";
import { MathText } from "@/components/math-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { MarkingView } from "@/lib/server/practice/marking";
import { cn } from "@/lib/utils";
import { fill } from "../../../practice/copy";
import { Filled } from "../../../practice/filled";
import { TUTOR_PRACTICE_COPY as P, type TutorPracticeCopyKey } from "../../practice-copy";

type Mark = "correct" | "partly" | "wrong";

/** What each marking error and refusal from the save route shows. */
const ERRORS: Readonly<Record<string, TutorPracticeCopyKey>> = {
  unanswered: "errorUnanswered",
  "unknown-question": "errorUnknownQuestion",
  comment: "errorComment",
  "not-found": "errorMarksOther",
  forbidden: "errorMarksOther",
  "not-submitted": "errorNotSubmitted",
  drive: "errorDrive",
  unreadable: "errorUnreadable",
  invalid: "errorMarksOther",
};

/** The tree's colors, as on the report form: correct → green, partly → yellow, wrong → red. */
const MARKS: { mark: Mark; label: TutorPracticeCopyKey; on: string }[] = [
  { mark: "correct", label: "markCorrect", on: "border-green-700 bg-green-700 text-white" },
  { mark: "partly", label: "markPartly", on: "border-yellow-500 bg-yellow-300 text-black" },
  { mark: "wrong", label: "markWrong", on: "border-red-700 bg-red-700 text-white" },
];
const textarea = "min-h-20 w-full rounded-lg border border-input bg-card px-3 py-2 text-base";

export function MarkingForm({ view }: { view: MarkingView }) {
  const [marks, setMarks] = useState<Record<string, { mark: Mark | null; comment: string }>>(() =>
    Object.fromEntries(view.questions.map(q => [q.id, { mark: q.mark?.mark ?? null, comment: q.mark?.comment ?? "" }])));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [general, setGeneral] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const update = (id: string, change: Partial<{ mark: Mark | null; comment: string }>) =>
    setMarks(previous => ({ ...previous, [id]: { ...previous[id], ...change } }));

  async function save() {
    if (saving) return;
    setSaving(true);
    setErrors({});
    setGeneral("");
    setNotice("");
    const chosen = view.questions.filter(q => marks[q.id]?.mark).map(q => ({ questionId: q.id, mark: marks[q.id].mark, comment: marks[q.id].comment }));
    try {
      const response = await fetch(`/tutor/marking/${view.assignmentId}/save`, {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ marks: chosen }),
      });
      const data = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        const remaining = Number(data.remaining);
        setNotice(remaining === 0 ? P.marksSaved : fill(P.marksRemaining, { k: remaining }));
      } else if (data.kind === "invalid" && Array.isArray(data.errors)) {
        const byQuestion: Record<string, string[]> = {};
        for (const e of data.errors as { questionId: string; code: string }[]) {
          const q = view.questions.find(x => x.id === e.questionId);
          (byQuestion[e.questionId] ??= []).push(fill(P[ERRORS[e.code] ?? "errorMarksOther"], { n: q?.number ?? "" }));
        }
        setErrors(byQuestion);
      } else {
        setGeneral(P[ERRORS[String(data.error)] ?? "errorMarksOther"]);
      }
    } catch {
      setGeneral(P.errorMarksOther);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <ol className="space-y-3">
        {view.questions.map(q => {
          const current = marks[q.id];
          return (
            <li key={q.id}>
              <Card className="gap-3 px-4 py-4 sm:px-6">
                <h2 className="text-lg font-bold"><Filled text={P.questionHeading} values={{ n: q.number }} /></h2>
                <p className="text-base sm:text-lg"><MathText text={q.prompt} /></p>
                {q.files.length === 0 ? <p className="text-sm text-muted-foreground">{P.noAnswer}</p> : <>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {q.files.map(f => (
                      <li key={f.id}>
                        {f.mimeType === "application/pdf"
                          ? <a className="flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" href={`/files/${f.fileId}`} target="_blank" rel="noopener">
                            <FileText aria-hidden="true" className="size-5 shrink-0" /><bdi dir="ltr">{f.name}</bdi>
                          </a>
                          : <a href={`/files/${f.fileId}`} target="_blank" rel="noopener">
                            {/* eslint-disable-next-line @next/next/no-img-element -- a private file, served as it is */}
                            <img src={`/files/${f.fileId}`} alt={f.name} className="w-full rounded-lg border border-border" loading="lazy" />
                          </a>}
                      </li>
                    ))}
                  </ul>
                  <div role="group" aria-label={fill(P.questionHeading, { n: q.number })} className="flex flex-wrap gap-2">
                    {MARKS.map(m => (
                      <Button key={m.mark} type="button" variant="outline" aria-pressed={current.mark === m.mark} disabled={saving}
                        className={cn(current.mark === m.mark && m.on)} onClick={() => update(q.id, { mark: current.mark === m.mark ? null : m.mark })}>
                        {P[m.label]}
                      </Button>
                    ))}
                  </div>
                  <label className="grid gap-1 text-sm font-semibold">
                    {P.commentLabel}
                    <textarea className={textarea} maxLength={500} value={current.comment} disabled={saving} onChange={event => update(q.id, { comment: event.target.value })} />
                  </label>
                </>}
                {errors[q.id] && <div role="alert" className="text-sm text-destructive">{errors[q.id].map(e => <p key={e}>{e}</p>)}</div>}
              </Card>
            </li>
          );
        })}
      </ol>
      <div aria-live="polite" className="text-sm">
        {general && <p className="text-destructive">{general}</p>}
        {notice && <p className="text-[var(--chart-positive)]">{notice}</p>}
      </div>
      <Button type="submit" size="lg" disabled={saving}><Save aria-hidden="true" /> {saving ? P.savingMarks : P.saveMarks}</Button>
    </form>
  );
}
