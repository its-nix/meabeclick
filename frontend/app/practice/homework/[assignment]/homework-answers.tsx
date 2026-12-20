"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertDialog } from "radix-ui";
import { FileText, Paperclip, Send, X } from "lucide-react";
import { MathText } from "@/components/math-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { AnswerFileRow, HomeworkPageView } from "@/lib/server/practice/answers";
import { cn } from "@/lib/utils";
import { fill, PRACTICE_COPY as C, type PracticeCopyKey } from "../../copy";
import { Filled } from "../../filled";

/** What each refusal from the homework routes shows. */
const ERRORS: Readonly<Record<string, PracticeCopyKey>> = {
  "not-found": "errorOther",
  forbidden: "errorOther",
  closed: "errorClosed",
  question: "errorOther",
  type: "errorType",
  size: "errorSize",
  empty: "errorEmpty",
  count: "errorCount",
  rate: "errorRate",
  heic: "errorHeic",
  drive: "errorDrive",
  unreadable: "errorOther",
  invalid: "errorOther",
};

const MARK_TEXT: Readonly<Record<"correct" | "partly" | "wrong", PracticeCopyKey>> = { correct: "markCorrect", partly: "markPartly", wrong: "markWrong" };
const MARK_CLASS = { correct: "text-[var(--chart-positive)]", partly: "text-[var(--chart-secondary)]", wrong: "text-destructive" } as const;

async function reply(response: Response): Promise<Record<string, unknown>> {
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}
const messageOf = (code: unknown): string => C[typeof code === "string" ? ERRORS[code] ?? "errorOther" : "errorOther"];

function Files({ files, number, onRemove, busy }: { files: AnswerFileRow[]; number: number; onRemove?: (f: AnswerFileRow) => void; busy: boolean }) {
  if (files.length === 0) return null;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {files.map((f, k) => (
        <li key={f.id} className="flex flex-col gap-1 rounded-lg border border-border bg-card p-1.5">
          {f.mimeType === "application/pdf"
            ? <a className="flex min-h-20 items-center gap-2 px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline" href={`/files/${f.fileId}`} target="_blank" rel="noopener">
              <FileText aria-hidden="true" className="size-5 shrink-0" /><bdi className="min-w-0 truncate" dir="ltr">{f.name}</bdi>
            </a>
            : <a href={`/files/${f.fileId}`} target="_blank" rel="noopener">
              {/* eslint-disable-next-line @next/next/no-img-element -- a private file, served as it is */}
              <img src={`/files/${f.fileId}`} alt={fill(C.fileAlt, { n: number, k: k + 1 })} className="aspect-square w-full rounded-md object-cover" loading="lazy" />
            </a>}
          {onRemove && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onRemove(f)}><X aria-hidden="true" /> {C.removeFile}</Button>}
        </li>
      ))}
    </ul>
  );
}

export function HomeworkAnswers({ view }: { view: HomeworkPageView }) {
  const router = useRouter();
  const [files, setFiles] = useState<Record<string, AnswerFileRow[]>>(() => Object.fromEntries(view.questions.map(q => [q.id, q.files])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<Record<string, number>>({});
  const [status, setStatus] = useState(view.status);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const open = status === "open";
  const unanswered = view.questions.filter(q => (files[q.id] ?? []).length === 0).length;

  const setError = (questionId: string, message: string) => setErrors(previous => ({ ...previous, [questionId]: message }));
  const anyUploading = Object.values(uploading).some(n => n > 0);
  const busy = (questionId: string, delta: number) => setUploading(previous => ({ ...previous, [questionId]: (previous[questionId] ?? 0) + delta }));

  async function upload(questionId: string, chosen: FileList | null) {
    if (!chosen || chosen.length === 0) return;
    setError(questionId, "");
    // Each file is its own request: one refused file leaves the others saved.
    for (const file of Array.from(chosen)) {
      busy(questionId, 1);
      try {
        const form = new FormData();
        form.set("question", questionId);
        form.set("file", file);
        const response = await fetch(`/practice/homework/${view.assignmentId}/files`, { method: "POST", body: form, cache: "no-store" });
        const data = await reply(response);
        if (response.ok) {
          const added = data.file as AnswerFileRow;
          setFiles(previous => ({ ...previous, [questionId]: [...(previous[questionId] ?? []), added] }));
        } else {
          setError(questionId, response.status === 413 ? C.errorSize : messageOf(data.error));
          if (data.error === "closed") setStatus("submitted");
        }
      } catch {
        setError(questionId, C.errorDrive);
      } finally {
        busy(questionId, -1);
      }
    }
  }

  async function remove(questionId: string, f: AnswerFileRow) {
    setError(questionId, "");
    busy(questionId, 1);
    try {
      const response = await fetch(`/practice/homework/${view.assignmentId}/remove`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file: f.id }), cache: "no-store",
      });
      const data = await reply(response);
      if (response.ok || data.error === "not-found") setFiles(previous => ({ ...previous, [questionId]: (previous[questionId] ?? []).filter(x => x.id !== f.id) }));
      else setError(questionId, messageOf(data.error));
    } catch {
      setError(questionId, C.errorOther);
    } finally {
      busy(questionId, -1);
    }
  }

  async function submit() {
    setSubmitting(true);
    setSubmitError("");
    try {
      const response = await fetch(`/practice/homework/${view.assignmentId}/submit`, { method: "POST", cache: "no-store" });
      const data = await reply(response);
      if (response.ok || data.error === "closed") {
        setStatus("submitted");
        setConfirming(false);
        router.refresh();
      } else {
        setSubmitError(data.error === "empty" ? C.errorEmptySubmit : messageOf(data.error));
        setConfirming(false);
      }
    } catch {
      setSubmitError(C.errorOther);
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {status === "submitted" && <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2">{C.submitted}</p>}
      {status === "marked" && <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 font-semibold">{C.markedHeading}</p>}
      <ol className="space-y-3">
        {view.questions.map(q => {
          const mine = files[q.id] ?? [];
          const loading = (uploading[q.id] ?? 0) > 0;
          return (
            <li key={q.id}>
              <Card className="gap-3 px-4 py-4 sm:px-6">
                <h2 className="text-lg font-bold"><Filled text={C.questionHeading} values={{ n: q.number }} /></h2>
                <p className="text-base sm:text-lg"><MathText text={q.prompt} /></p>
                <Files files={mine} number={q.number} busy={loading} onRemove={open ? f => void remove(q.id, f) : undefined} />
                {status === "marked" && mine.length === 0 && <p className="text-sm text-muted-foreground">{C.noAnswer}</p>}
                {status === "marked" && q.mark && <div className="space-y-1">
                  <p className={cn("font-bold", MARK_CLASS[q.mark.mark])}>{C[MARK_TEXT[q.mark.mark]]}</p>
                  {q.mark.comment && <p><span className="font-semibold">{C.commentLabel}</span> <MathText text={q.mark.comment} /></p>}
                </div>}
                {open && <div className="space-y-1">
                  <label className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-input bg-card px-4 text-sm font-bold focus-within:ring-2 focus-within:ring-ring", loading && "pointer-events-none opacity-50")}>
                    <Paperclip aria-hidden="true" className="size-4" />
                    {C.addFile}
                    <input type="file" className="sr-only" accept="image/jpeg,image/png,application/pdf" multiple disabled={loading}
                      onChange={event => { const input = event.currentTarget; void upload(q.id, input.files).then(() => { input.value = ""; }); }} />
                  </label>
                  <p className="text-xs text-muted-foreground">{C.fileHint}</p>
                </div>}
                <div aria-live="polite" className="text-sm">
                  {loading && <p className="text-muted-foreground">{C.uploading}</p>}
                  {errors[q.id] && <p className="text-destructive">{errors[q.id]}</p>}
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
      {open && <div className="space-y-2">
        <AlertDialog.Root open={confirming} onOpenChange={next => { if (!submitting) setConfirming(next); }}>
          <AlertDialog.Trigger asChild>
            <Button type="button" size="lg" disabled={anyUploading}><Send aria-hidden="true" /> {C.submit}</Button>
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/45" />
            <AlertDialog.Content className="fixed inset-0 z-50 m-auto h-fit w-[min(26rem,calc(100%-1.5rem))] space-y-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl">
              <AlertDialog.Title className="text-lg font-bold">{C.submitConfirm}</AlertDialog.Title>
              {unanswered > 0 && <AlertDialog.Description className="text-sm text-muted-foreground"><Filled text={C.submitUnanswered} values={{ k: unanswered }} /></AlertDialog.Description>}
              <div className="flex flex-wrap justify-end gap-2">
                <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={submitting}>{C.submitCancel}</Button></AlertDialog.Cancel>
                <Button type="button" disabled={submitting || anyUploading} onClick={() => void submit()}>{submitting ? C.submitting : C.submit}</Button>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
        <p aria-live="polite" className="text-sm text-destructive">{submitError}</p>
      </div>}
    </div>
  );
}
