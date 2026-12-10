"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { GRADE_BUTTON, GRADE_LABEL, GRADES } from "../../../../../src/lib/homework-grade";
import type { TutorStudentActivity } from "../../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "../../dashboard/dashboard-api";
import { textInput } from "../../dashboard/new-student";
import { staffPanel } from "../../dashboard/staff-ui";

export function StudentActivity({ code, showHomework }: { code: string; showHomework: boolean }) {
  const path = `/api/students/${encodeURIComponent(code)}/activity`;
  const [data, setData] = useState<TutorStudentActivity | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    dashboardRequest<TutorStudentActivity>(path).then(result => {
      if (active) { setData(result); setError(""); }
    }).catch(() => {
      if (active) setError("לא הצלחנו לטעון את פרטי התיק.");
    });
    return () => { active = false; };
  }, [path, reload]);

  async function update(method: "POST" | "PATCH" | "DELETE", body?: object, id?: string) {
    setBusy(true);
    setError("");
    try {
      setData(await dashboardRequest<TutorStudentActivity>(id ? `${path}?id=${encodeURIComponent(id)}` : path, method, body));
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את העדכון. אפשר לנסות שוב.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const task = String(fields.get("task") ?? "").trim();
    if (task && await update("POST", { kind: "homework", task, date: fields.get("date") })) form.reset();
  }

  return (
    <section className={staffPanel}>
      <h2 className="text-xl font-bold">{showHomework ? "שיעורי בית" : "שיעורים בתיק"}</h2>
      {error && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-destructive">{error}</p>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setReload(value => value + 1)}>לנסות שוב</Button>
      </div>}
      {!data && !error && <p role="status" className="text-muted-foreground">טוענים את פרטי התיק…</p>}
      {data && showHomework && (
        <>
          <details className="mt-3 rounded-xl border border-border px-3">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">הוספת שיעורי בית</summary>
            <form onSubmit={assign} className="grid gap-3 pb-4">
              <label className="grid gap-1">משימה<input name="task" className={textInput} required /></label>
              <label className="grid gap-1">תאריך הגשה<input name="date" type="date" className={textInput} /></label>
              <div><Button type="submit" disabled={busy}>שמירה</Button></div>
            </form>
          </details>
          {data.homework.length ? (
            <ul className="mt-3 divide-y divide-border">
              {data.homework.map(task => (
                <li key={task.id} className="grid gap-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <strong className="break-words">{task.task}</strong>
                    <bdi className="text-sm text-muted-foreground">{task.date}</bdi>
                  </div>
                  {task.answer && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3">{task.answer}</p>}
                  <label className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" aria-label={`סימון הגשה: ${task.task}`} className="size-5" checked={task.submitted} disabled={busy} onChange={event => update("PATCH", { kind: "homework", id: Number(task.id), submitted: event.target.checked })} /> הוגש
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {task.submitted && !task.graded && GRADES.map(grade => (
                      <Button key={grade} type="button" variant="outline" disabled={busy} onClick={() => update("PATCH", { kind: "homework", id: Number(task.id), grade })}>
                        {GRADE_BUTTON[grade]}
                      </Button>
                    ))}
                    {task.grade && (
                      <>
                        <span>{GRADE_LABEL[task.grade]}</span>
                        <Button type="button" variant="ghost" disabled={busy} onClick={() => update("PATCH", { kind: "homework", id: Number(task.id), grade: null })}>ביטול ציון</Button>
                      </>
                    )}
                    <Button type="button" variant="ghost" disabled={busy} className="text-destructive" onClick={() => {
                      if (window.confirm("למחוק את שיעורי הבית האלה?")) void update("DELETE", undefined, task.id);
                    }}>מחיקת שיעורי הבית</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-muted-foreground">אין עדיין שיעורי בית. מטלות שתוסיפו ב״הוספת שיעורי בית״ יופיעו כאן.</p>}
        </>
      )}
      {data && !showHomework && (
        data.lessons.length ? <ul className="mt-3 divide-y divide-border">
          {data.lessons.map(lesson => <li key={lesson.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{lesson.title ?? lesson.topic ?? "שיעור"}</span>
            {lesson.lessonAt && <bdi className="text-sm text-muted-foreground">{lesson.lessonAt.slice(0, 10)}</bdi>}
          </li>)}
        </ul> : <p className="mt-3 text-muted-foreground">אין שיעורים קודמים בתיק.</p>
      )}
    </section>
  );
}
