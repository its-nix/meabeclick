"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog } from "radix-ui";
import { Check, RotateCcw, Save, Trash2 } from "lucide-react";
import { MathText } from "@/components/math-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { HomeworkReviewView } from "@/lib/server/practice/review";
import { cn } from "@/lib/utils";
import { fill } from "../../../practice/copy";
import { Filled } from "../../../practice/filled";
import { TUTOR_PRACTICE_COPY as P, type TutorPracticeCopyKey } from "../../practice-copy";

/** What each edit error and refusal from the save route shows. */
const ERRORS: Readonly<Record<string, TutorPracticeCopyKey>> = {
  empty: "errorEmpty",
  long: "errorLong",
  math: "errorMath",
  personal: "errorPersonal",
  none: "errorNone",
  "unknown-question": "errorUnknownQuestion",
  "not-found": "errorOther",
  forbidden: "errorOther",
  stale: "errorStale",
  approved: "errorApproved",
  dismissed: "errorDismissed",
  drive: "errorDrive",
  unreadable: "errorUnreadable",
  invalid: "errorOther",
};

type Question = HomeworkReviewView["questions"][number] & { removed: boolean };
const textarea = "min-h-28 w-full rounded-lg border border-input bg-card px-3 py-2 text-base";

export function HomeworkEditor({ view }: { view: HomeworkReviewView }) {
  const router = useRouter();
  const [questions, setQuestions] = useState<Question[]>(() => view.questions.map(q => ({ ...q, removed: false })));
  const [base, setBase] = useState(view.version);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [general, setGeneral] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<"save" | "approve" | null>(null);
  const [confirming, setConfirming] = useState(false);

  const update = (id: string, change: Partial<Question>) => setQuestions(previous => previous.map(q => (q.id === id ? { ...q, ...change } : q)));

  async function save(approve: boolean) {
    if (saving) return;
    setSaving(approve ? "approve" : "save");
    setErrors({});
    setGeneral("");
    setNotice("");
    const kept = questions.filter(q => !q.removed);
    try {
      const response = await fetch(`/tutor/homework/${view.itemId}/save`, {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ baseVersion: base, questions: kept.map(q => ({ id: q.id, prompt: q.prompt })), approve }),
      });
      const data = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        const version = Number(data.version);
        setBase(version);
        setQuestions(kept);
        setNotice(data.approved ? P.approved : fill(P.saved, { version }));
        router.refresh();
      } else if (data.kind === "invalid" && Array.isArray(data.errors)) {
        const byQuestion: Record<string, string[]> = {};
        const rest: string[] = [];
        for (const e of data.errors as { questionId: string | null; code: string }[]) {
          const q = questions.find(x => x.id === e.questionId);
          const text = fill(P[ERRORS[e.code] ?? "errorOther"], { n: q?.number ?? "" });
          if (q) (byQuestion[q.id] ??= []).push(text);
          else rest.push(text);
        }
        setErrors(byQuestion);
        setGeneral(rest.join(" "));
      } else {
        setGeneral(P[ERRORS[String(data.error)] ?? "errorOther"]);
      }
    } catch {
      setGeneral(P.errorOther);
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        {questions.map(q => (
          <li key={q.id}>
            <Card className={cn("gap-3 px-4 py-4 sm:px-6", q.removed && "opacity-60")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold"><Filled text={P.questionHeading} values={{ n: q.number }} /></h2>
                <Button type="button" size="sm" variant="outline" aria-pressed={q.removed} disabled={saving !== null} onClick={() => update(q.id, { removed: !q.removed })}>
                  {q.removed ? <><RotateCcw aria-hidden="true" /> {P.restoreQuestion}</> : <><Trash2 aria-hidden="true" /> {P.removeQuestion}</>}
                </Button>
              </div>
              {q.removed ? <p className="text-sm text-muted-foreground">{P.removedNote}</p> : <>
                <p className="text-base sm:text-lg"><MathText text={q.prompt} /></p>
                <label className="grid gap-1 text-sm font-semibold">
                  {P.promptLabel}
                  <textarea className={textarea} maxLength={1500} value={q.prompt} disabled={saving !== null} onChange={event => update(q.id, { prompt: event.target.value })} />
                </label>
              </>}
              <p className="text-sm text-muted-foreground">{P.skillsLabel} {q.skills.map(s => s.title).join(", ")}</p>
              {errors[q.id] && <div role="alert" className="text-sm text-destructive">{errors[q.id].map(e => <p key={e}>{e}</p>)}</div>}
            </Card>
          </li>
        ))}
      </ol>
      <div aria-live="polite" className="text-sm">
        {general && <p className="text-destructive">{general}</p>}
        {notice && <p className="text-[var(--chart-positive)]">{notice}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="lg" disabled={saving !== null} onClick={() => void save(true)}><Check aria-hidden="true" /> {saving === "approve" ? P.saving : P.approve}</Button>
        <Button type="button" size="lg" variant="outline" disabled={saving !== null} onClick={() => void save(false)}><Save aria-hidden="true" /> {saving === "save" ? P.saving : P.save}</Button>
        <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
          <AlertDialog.Trigger asChild>
            <Button type="button" variant="ghost" disabled={saving !== null}>{P.dismiss}</Button>
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/45" />
            <AlertDialog.Content className="fixed inset-0 z-50 m-auto h-fit w-[min(26rem,calc(100%-1.5rem))] space-y-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl">
              <AlertDialog.Title className="text-lg font-bold">{P.dismissConfirm}</AlertDialog.Title>
              <AlertDialog.Description className="sr-only">{P.dismissConfirm}</AlertDialog.Description>
              <form method="post" action={`/tutor/homework/${view.itemId}/dismiss`} className="flex flex-wrap justify-end gap-2">
                <AlertDialog.Cancel asChild><Button type="button" variant="outline">{P.dismissNo}</Button></AlertDialog.Cancel>
                <Button type="submit" variant="destructive">{P.dismissYes}</Button>
              </form>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    </div>
  );
}
