"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { formatAgorot } from "../../../../src/lib/plans";
import type { TutorDashboard } from "../../../../src/lib/tutor-dashboard-frontend";

const monthName = new Intl.DateTimeFormat("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });

export function OwnerFinance({ finance }: { finance: TutorDashboard["finance"] }) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  if (!finance) return <div className="my-3 flex flex-wrap items-center gap-2">
    <p role="alert">לא הצלחנו לטעון את סיכום הגבייה.</p>
    <Button type="button" variant="outline" disabled={refreshing} onClick={() => refresh(() => router.refresh())}>
      {refreshing ? "טוענים את סיכום הגבייה…" : "ניסיון נוסף"}
    </Button>
  </div>;

  const debt = [
    ["0–30 יום", finance.ageing.days0To30],
    ["31–60 יום", finance.ageing.days31To60],
    ["מעל 60 יום", finance.ageing.daysOver60],
  ] as const;
  return <div className="my-3 grid gap-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <section className="rounded-xl border border-border p-3">
        <h3 className="font-bold">יתרה לפי גיל החוב</h3>
        <dl className="mt-1 grid gap-1">
          {debt.map(([label, amount]) => <div key={label} className="flex flex-wrap justify-between gap-x-2">
            <dt><bdi>{label}</bdi></dt><dd><bdi>{formatAgorot(amount)}</bdi></dd>
          </div>)}
        </dl>
      </section>
      <section className="rounded-xl border border-border p-3">
        <h3 className="font-bold">גבייה לפי חודש</h3>
        {finance.collectedByMonth.length ? <dl className="mt-1 grid gap-1">
          {finance.collectedByMonth.map(month => <div key={month.month} className="flex flex-wrap justify-between gap-x-2">
            <dt>{monthName.format(new Date(month.month + "-01T00:00:00Z"))}</dt>
            <dd><bdi>{formatAgorot(month.amountAgorot)}</bdi>
              {month.approximateAgorot > 0 && <span className="block text-sm text-muted-foreground">
                לפי תאריך החיוב בקירוב <bdi>{formatAgorot(month.approximateAgorot)}</bdi>
              </span>}
            </dd>
          </div>)}
        </dl> : <p className="text-muted-foreground">אין תשלומים שנגבו בטווח הזה.</p>}
      </section>
    </div>
    <p>דיווחי תשלום מהמשפחות שממתינים לאישור <strong>{finance.pendingClaims}</strong></p>
    {finance.exceptions.length > 0 && <section>
      <h3 className="font-bold">חריגים לבדיקה</h3>
      <ul className="divide-y">
        {finance.exceptions.map(item => <li key={item.chargeId} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
          <a href={`/app/students/${encodeURIComponent(item.studentCode)}?tab=payments`} className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">
            <bdi>{item.studentName}</bdi>
          </a>
          <span className="text-sm text-muted-foreground">{item.type === "paid_cancelled_booking" ? "שולם על שיעור שבוטל" : "דיווח שממתין מעל 7 ימים"} · <bdi>{item.date}</bdi> · <bdi>{formatAgorot(item.amountAgorot)}</bdi></span>
        </li>)}
      </ul>
    </section>}
  </div>;
}
