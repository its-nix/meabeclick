"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { israelToday } from "../../../../../src/lib/dates";
import { formatAgorot, PLANS } from "../../../../../src/lib/plans";
import type { TutorStudentLedger } from "../../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "../../dashboard/dashboard-api";
import { textInput } from "../../dashboard/new-student";

const filters = { all: "הכול", owed: "פתוח", paid: "שולם", void: "בוטל" } as const;

export function StudentPayments({ code }: { code: string }) {
  const path = `/api/payments?student=${encodeURIComponent(code)}`;
  const [ledger, setLedger] = useState<TutorStudentLedger | null>(null);
  const [filter, setFilter] = useState<keyof typeof filters>("all");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    dashboardRequest<TutorStudentLedger>(path).then(result => { if (active) setLedger(result); })
      .catch(() => {
        if (active) { setError("לא ניתן לטעון כרגע את החיובים."); setStale(true); }
      });
    return () => { active = false; };
  }, [path]);

  async function refresh() {
    try {
      setLedger(await dashboardRequest<TutorStudentLedger>(path));
      setStale(false);
      setError("");
    } catch {
      setStale(true);
      setError("לא ניתן לעדכן את החיובים. הרשימה אינה מעודכנת.");
    }
  }

  async function update(url: string, method: string, data: object) {
    if (busy || stale) return false;
    setBusy(true);
    setError("");
    try {
      await dashboardRequest(url, method, data);
      await refresh();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "העדכון לא נשמר.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const saved = await update("/api/payments", "POST", {
      studentCode: code,
      date: values.get("date"),
      kind: values.get("kind"),
      amountAgorot: Math.round(Number(values.get("amount")) * 100),
      paid: values.get("paid") === "paid",
      note: values.get("note"),
    });
    if (saved) form.reset();
  }

  const visible = ledger?.charges.filter(charge => filter === "all" || charge.status === filter) ?? [];
  const locked = busy || stale || !ledger;

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-6">
      <h2 className="text-xl font-bold">תשלומים</h2>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
      {stale && <Button type="button" variant="outline" onClick={refresh}>ניסיון טעינה נוסף</Button>}
      {ledger ? (
        <div className="mt-3 flex flex-wrap gap-3">
          <div className="rounded-lg bg-muted p-3">לתשלום עכשיו <bdi className="font-bold">{formatAgorot(ledger.balance.dueAgorot)}</bdi></div>
          <div className="rounded-lg bg-muted p-3">שולם <bdi className="font-bold">{formatAgorot(ledger.balance.paidAgorot)}</bdi></div>
        </div>
      ) : !stale && <p role="status">טוענים את הרישומים…</p>}
      {!stale && (
        <details className="mt-3 rounded-xl border border-border px-3">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">הוספת חיוב עבור שיעור</summary>
          <form className="grid gap-3 pb-4 sm:grid-cols-2" onSubmit={add}>
            <label className="grid gap-1">תאריך<input className={textInput} type="date" name="date" defaultValue={israelToday()} required /></label>
            <label className="grid gap-1">סוג השיעור
              <select className={textInput} name="kind">{PLANS.map(plan => <option key={plan.kind} value={plan.kind}>{plan.name}</option>)}</select>
            </label>
            <label className="grid gap-1">סכום בשקלים<input className={textInput} name="amount" type="number" min="0.01" step="0.01" required /></label>
            <label className="grid gap-1">מצב תשלום<select className={textInput} name="paid"><option value="owed">פתוח</option><option value="paid">שולם</option></select></label>
            <label className="grid gap-1 sm:col-span-2">הערות<input className={textInput} name="note" maxLength={1000} /></label>
            <div><Button type="submit" disabled={locked}>שמירת חיוב</Button></div>
          </form>
        </details>
      )}
      {ledger && (
        <>
          <div className="mt-4 flex flex-wrap gap-1" role="group" aria-label="סינון חיובים">
            {(Object.keys(filters) as (keyof typeof filters)[]).map(key => (
              <Button key={key} type="button" variant={filter === key ? "secondary" : "ghost"} aria-pressed={filter === key} onClick={() => setFilter(key)}>{filters[key]}</Button>
            ))}
          </div>
          {visible.length ? (
            <ul className="mt-2 divide-y divide-border">
              {visible.map(charge => (
                <li key={charge.id} className="grid gap-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{PLANS.find(plan => plan.kind === charge.kind)?.name ?? "שיעור"}</strong>
                      <bdi className="ms-2 text-muted-foreground">{charge.date}</bdi>
                    </div>
                    <bdi className="text-lg font-bold">{formatAgorot(charge.amount_agorot)}</bdi>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {charge.status === "paid" ? "שולם" : charge.status === "void" ? "בוטל" : charge.claimed_at ? "המשפחה דיווחה על תשלום" : "פתוח"}
                  </p>
                  {charge.note && <p className="break-words">{charge.note}</p>}
                  {charge.claim_note && <p className="break-words text-muted-foreground">{charge.claim_note}</p>}
                  {charge.status !== "void" && (
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" disabled={locked} onClick={() => update("/api/payments/mark", "POST", { ids: [charge.id], status: charge.status === "paid" ? "owed" : "paid" })}>{charge.status === "paid" ? "סימון כלא שולם" : "סימון כשולם"}</Button>
                      {charge.status === "owed" && charge.claimed_at && <Button type="button" variant="ghost" disabled={locked} onClick={() => update("/api/payments/claim", "DELETE", { ids: [charge.id] })}>דחיית דיווח</Button>}
                      <Button type="button" variant="ghost" className="text-destructive" disabled={locked} onClick={() => {
                        if (window.confirm("לבטל את החיוב הזה?")) void update("/api/payments/mark", "POST", { ids: [charge.id], status: "void" });
                      }}>ביטול חיוב</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-muted-foreground">אין חיובים בתצוגה זו.</p>}
        </>
      )}
    </section>
  );
}
