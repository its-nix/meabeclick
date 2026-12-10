"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { israelToday } from "../../../../../src/lib/dates";
import { formatAgorot, PLANS } from "../../../../../src/lib/plans";
import type { TutorStudentLedger } from "../../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest, DashboardRequestError } from "../../dashboard/dashboard-api";
import { textInput } from "../../dashboard/new-student";
import { staffPanel } from "../../dashboard/staff-ui";

const filters = { all: "הכול", owed: "פתוח", paid: "שולם", void: "בוטל" } as const;
const methods = { cash: "מזומן", bit: "ביט", transfer: "העברה בנקאית", paybox: "פייבוקס", other: "אחר" };
const paymentErrors = new Map([
  ["unknown_charge", "החיוב לא נמצא."],
  ["amount_mismatch", "סכום החיוב השתנה. בדקו את הסכום המעודכן ונסו שוב."],
  ["void_charge", "החיוב בוטל ואי אפשר לאשר עליו תשלום."],
  ["reference_conflict", "אסמכתת התשלום מתנגשת עם אישור קיים."],
]);

function ConfirmationFields() {
  return <>
    <label className="grid gap-1">אמצעי תשלום (רשות)
      <select className={textInput} name="method">
        <option value="">ללא ציון אמצעי</option>
        {Object.entries(methods).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <label className="grid gap-1">הערה פנימית על התשלום (רשות)
      <input className={textInput} name="paymentNote" maxLength={200} />
    </label>
  </>;
}

export function StudentPayments({ code }: { code: string }) {
  const path = `/api/payments?student=${encodeURIComponent(code)}`;
  const [ledger, setLedger] = useState<TutorStudentLedger | null>(null);
  const [filter, setFilter] = useState<keyof typeof filters>("all");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [notice, setNotice] = useState("");
  const [addPaid, setAddPaid] = useState(false);

  useEffect(() => {
    let active = true;
    dashboardRequest<TutorStudentLedger>(path).then(result => { if (active) setLedger(result); })
      .catch(() => {
        if (active) { setRefreshError("לא הצלחנו לטעון את החיובים."); setStale(true); }
      });
    return () => { active = false; };
  }, [path]);

  async function refresh() {
    try {
      setLedger(await dashboardRequest<TutorStudentLedger>(path));
      setStale(false);
      setRefreshError("");
    } catch {
      setStale(true);
      setRefreshError("לא הצלחנו לרענן את החיובים, ולכן הרשימה כאן לא עדכנית.");
    }
  }

  async function update(url: string, method: string, data: object) {
    if (busy || stale) return null;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await dashboardRequest<{ reused?: boolean }>(url, method, data);
      await refresh();
      return result;
    } catch (problem) {
      const fallback = "לא הצלחנו לעדכן את התשלום. אפשר לנסות שוב.";
      const message = problem instanceof DashboardRequestError
        ? problem.status === 401 ? problem.message : paymentErrors.get(problem.code ?? "") ?? fallback
        : fallback;
      setError(message);
      await refresh();
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    if (busy) return;
    setBusy(true);
    try { await refresh(); } finally { setBusy(false); }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const paid = values.get("paid") === "paid";
    const saved = await update("/api/payments", "POST", {
      studentCode: code,
      date: values.get("date"),
      kind: values.get("kind"),
      amountAgorot: Math.round(Number(values.get("amount")) * 100),
      paid,
      note: values.get("note"),
      ...(paid ? { method: values.get("method") || undefined, paymentNote: values.get("paymentNote") || undefined } : {}),
    });
    if (saved?.reused) {
      setNotice("החיוב הזה כבר נרשם. פרטי התשלום שהזנתם כעת לא נשמרו.");
    } else if (saved) {
      form.reset();
      setAddPaid(false);
    }
  }

  const visible = ledger?.charges.filter(charge => filter === "all" || charge.status === filter) ?? [];
  const locked = busy || stale || !ledger;

  return (
    <section className={staffPanel}>
      <h2 className="text-xl font-bold">תשלומים</h2>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
      {refreshError && <p role="alert" className="mt-2 text-destructive">{refreshError}</p>}
      {notice && <p role="status" className="mt-2">{notice}</p>}
      {stale && <Button type="button" variant="outline" disabled={busy} onClick={retry}>{busy ? "טוענים את החיובים…" : "לנסות שוב"}</Button>}
      {ledger ? (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:gap-3">
          <div className="min-w-0 rounded-lg border border-border bg-secondary p-3 sm:p-4">
            <dt className="text-sm font-semibold text-secondary-foreground">לתשלום עכשיו</dt>
            <dd className="text-xl leading-tight font-bold tabular-nums [overflow-wrap:anywhere] sm:text-2xl"><bdi>{formatAgorot(ledger.balance.dueAgorot)}</bdi></dd>
          </div>
          <div className="min-w-0 rounded-lg border border-border bg-muted p-3 sm:p-4">
            <dt className="text-sm font-semibold text-muted-foreground">שולם</dt>
            <dd className="text-xl leading-tight font-bold tabular-nums [overflow-wrap:anywhere] sm:text-2xl"><bdi>{formatAgorot(ledger.balance.paidAgorot)}</bdi></dd>
          </div>
        </dl>
      ) : !stale && <p role="status">טוענים את החיובים…</p>}
      {ledger && (
        <details className="mt-4 rounded-lg border border-border bg-background px-3">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">הוספת חיוב עבור שיעור</summary>
          <form className="grid gap-3 pb-4 sm:grid-cols-2" onSubmit={add}>
            <label className="grid gap-1">תאריך<input className={textInput} type="date" name="date" defaultValue={israelToday()} required /></label>
            <label className="grid gap-1">סוג השיעור
              <select className={textInput} name="kind">{PLANS.map(plan => <option key={plan.kind} value={plan.kind}>{plan.name}</option>)}</select>
            </label>
            <label className="grid gap-1">סכום בשקלים<input className={textInput} name="amount" type="number" min="0.01" step="0.01" required /></label>
            <label className="grid gap-1">מצב תשלום<select className={textInput} name="paid" value={addPaid ? "paid" : "owed"} onChange={event => setAddPaid(event.target.value === "paid")}><option value="owed">פתוח</option><option value="paid">שולם</option></select></label>
            <label className="grid gap-1 sm:col-span-2">הערות<input className={textInput} name="note" maxLength={1000} /></label>
            {addPaid && <ConfirmationFields />}
            <div><Button type="submit" disabled={locked}>שמירת חיוב</Button></div>
          </form>
        </details>
      )}
      {ledger && (
        <>
          <div className="mt-4 flex w-fit flex-wrap gap-1 rounded-lg bg-muted p-1" role="group" aria-label="סינון חיובים">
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
                      <Button type="button" variant="outline" disabled={locked} onClick={() => update("/api/payments/mark", "POST", charge.status === "paid"
                        ? { ids: [charge.id], status: "owed" }
                        : { ids: [charge.id], status: "paid", amountAgorot: charge.amount_agorot })}>{charge.status === "paid" ? "סימון כלא שולם" : "סימון כשולם"}</Button>
                      {charge.status === "owed" && charge.claimed_at && <Button type="button" variant="ghost" disabled={locked} onClick={() => update("/api/payments/claim", "DELETE", { ids: [charge.id] })}>דחיית דיווח</Button>}
                      <Button type="button" variant="ghost" className="text-destructive" disabled={locked} onClick={() => {
                        if (window.confirm("לבטל את החיוב הזה?")) void update("/api/payments/mark", "POST", { ids: [charge.id], status: "void" });
                      }}>ביטול חיוב</Button>
                    </div>
                  )}
                  {charge.status === "owed" && <details className="rounded-lg border border-border px-3">
                    <summary className="min-h-11 cursor-pointer py-2 font-semibold">אישור עם פרטים</summary>
                    <form className="grid gap-2 pb-3 sm:grid-cols-2" onSubmit={event => {
                      event.preventDefault();
                      const values = new FormData(event.currentTarget);
                      void update("/api/payments/mark", "POST", {
                        ids: [charge.id], status: "paid", amountAgorot: charge.amount_agorot,
                        method: values.get("method") || undefined, note: values.get("paymentNote") || undefined,
                      });
                    }}>
                      <ConfirmationFields />
                      <div><Button type="submit" disabled={locked}>אישור תשלום</Button></div>
                    </form>
                  </details>}
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-muted-foreground">אין חיובים בסינון הזה.</p>}
        </>
      )}
    </section>
  );
}
