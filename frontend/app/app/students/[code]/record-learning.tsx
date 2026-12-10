"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatDateTime } from "../../../../../src/lib/dates";
import { STATUSES, STATUS_LABEL, type SkillStatus } from "../../../../../src/lib/plan-status";
import type { TutorStudentProfile } from "../../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "../../dashboard/dashboard-api";
import { textInput } from "../../dashboard/new-student";
import { staffPanel as card } from "../../dashboard/staff-ui";

export function RecordPlan({ profile }: { profile: TutorStudentProfile }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const state = profile.plan;

  async function change(nodeId: number, status: SkillStatus, select: HTMLSelectElement, previous: SkillStatus) {
    if (!state) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await dashboardRequest(`/api/plans/${state.planId}/events`, "POST", {
        type: "status", nodeId, status, evidence: null, note: null,
      });
      setNotice("העדכון נשמר.");
      router.refresh();
    } catch (problem) {
      select.value = previous;
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את הסטטוס. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">תכנית למידה</h2>
        <a className={buttonVariants({ variant: "outline" })} href={`/app/plan/${encodeURIComponent(profile.code)}?returnTo=${encodeURIComponent(`/app/students/${profile.code}?tab=learning-plan`)}`}>
          {state ? "פתיחת תכנית מלאה" : "בחירת תכנית למידה"}
        </a>
      </div>
      {state ? (
        <div className="mt-3 divide-y divide-border">
          {state.topics.filter(topic => topic.visibility !== "hidden").map(topic => (
            <details key={topic.id} className="py-2">
              <summary className="min-h-11 cursor-pointer py-2">
                <strong>{topic.title}</strong> <span className="ms-2 text-sm text-muted-foreground">{topic.progress.completed} מתוך {topic.progress.total}</span>
              </summary>
              {topic.branches.filter(branch => branch.visibility !== "hidden").map(branch => (
                <div key={branch.id} className="my-2 rounded-xl border border-border px-3 py-2">
                  <h3 className="font-semibold">{branch.title}</h3>
                  {branch.skills.filter(skill => skill.visibility !== "hidden").map(skill => (
                    <label key={skill.id} className="grid items-center gap-2 border-b border-border py-2 last:border-0 sm:grid-cols-2">
                      <span>{skill.title}{skill.recommended ? " · מומלץ" : ""}</span>
                      <select className={textInput} value={skill.status} disabled={busy} onChange={event => change(skill.id, event.target.value as SkillStatus, event.currentTarget, skill.status)}>
                        {STATUSES.map(status => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              ))}
            </details>
          ))}
        </div>
      ) : <p className="mt-3 text-muted-foreground">עוד לא נבחרה תכנית למידה. אחרי הבחירה יופיעו כאן הנושאים וההתקדמות.</p>}
      {notice && <p role="status" className="mt-2">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </section>
  );
}

const results = { correct: "נכון", assisted: "נכון בעזרה", incorrect: "לא נכון" } as const;

export function RecordGameResults({ profile }: { profile: TutorStudentProfile }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const hydrated = useHydrated();

  async function decide(resultId: number, outcome: keyof typeof results) {
    setBusy(resultId);
    setError("");
    setNotice("");
    try {
      await dashboardRequest(`/api/students/${encodeURIComponent(profile.code)}/native-results`, "POST", { resultId, outcome });
      setNotice("ההכרעה נשמרה.");
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את ההכרעה. אפשר לנסות שוב.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={card} aria-labelledby="native-game-results">
      <h2 id="native-game-results" className="text-xl font-bold">תוצאות משחקים</h2>
      {profile.games.length ? (
        <div className="mt-3 divide-y divide-border">
          {profile.games.map(game => (
            <details key={game.key} className="py-2" open={game.rounds.some(round => round.outcome === "awaiting-review") || undefined}>
              <summary className="min-h-11 cursor-pointer py-2 font-bold">{game.gameTitle}</summary>
              <ul className="grid gap-3 pb-2">
                {game.rounds.map(round => (
                  <li key={round.id} className="grid gap-2 rounded-xl border border-border p-3">
                    <strong>{round.prompt || `שאלה ${round.roundId}`}</strong>
                    <p className="text-sm text-muted-foreground">
                      {round.skillTitle ?? "ללא מיומנות בתכנית"} · {round.attempts} ניסיונות
                      {round.seconds != null && ` · ${round.seconds} שניות`}
                      {round.difficulty != null && ` · רמה ${round.difficulty}`} · <bdi>{formatDateTime(round.at)}</bdi>
                    </p>
                    {round.outcome === "awaiting-review" ? (
                      <div className="grid gap-2">
                        <span>ממתין לבדיקת המורה</span>
                        <div role="group" aria-label="הכרעה בתשובה פתוחה" className="flex flex-wrap gap-2">
                          {(Object.keys(results) as (keyof typeof results)[]).map(outcome =>
                            <Button key={outcome} type="button" variant="outline" disabled={busy !== null || !hydrated} onClick={() => decide(round.id, outcome)}>{results[outcome]}</Button>
                          )}
                        </div>
                      </div>
                    ) : <span>{results[round.outcome]}</span>}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      ) : <p className="mt-3 text-muted-foreground">אין עדיין תוצאות משחקים. הן יופיעו כאן אחרי המשחק הראשון.</p>}
      {notice && <p role="status" className="mt-2">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </section>
  );
}
