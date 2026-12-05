import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { TutorHeader } from "@/components/tutor-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatAgorot } from "../../../../src/lib/plans";
import { HEARD_FROM_LABELS } from "../../../../src/lib/marketing-labels";
import type { MarketingPageData, MarketingRow } from "../../../../src/lib/frontend-tutor-contract";
import { StaffPageHeading, staffContent, staffPanel } from "../dashboard/staff-ui";
import { MarketingChart } from "./chart";

export const metadata: Metadata = { title: "שיווק", robots: { index: false, follow: false } };

const columns: [keyof MarketingRow, string][] = [
  ["source", "מקור"], ["campaign", "קמפיין"], ["content", "תוכן"], ["visitors", "מבקרים"],
  ["bookingClicks", "בדיקת מועד"], ["whatsappClicks", "וואטסאפ"], ["phoneClicks", "טלפון"],
  ["bookingsStarted", "התחילו הזמנה"], ["bookings", "הזמנות"],
  ["reportedLessons", "שיעורים עם דיווח"], ["secondLessons", "שיעור שני מדווח"],
];

const panel = staffPanel + " space-y-3";
const tableCell = "border-b border-border px-3 py-2 text-start whitespace-nowrap";

export default async function Marketing({ searchParams }: PageProps<"/app/marketing">) {
  const { days } = await searchParams;
  const query = new URLSearchParams(typeof days === "string" ? { days } : {});
  const data = await backendPage<MarketingPageData>(`/api/frontend/marketing?${query}`);
  const totals = [
    ["מבקרים", data.visitors],
    ["הזמנות", data.rows.reduce((total, row) => total + row.bookings, 0)],
    ["שיעורים עם דיווח", data.completion.reportedLessons],
    ["שיעור שני מדווח", data.completion.secondLessons],
  ];
  const hasActivity = data.trends.some(day => day.visitors || day.bookings);
  const paid = data.trends.reduce((total, day) => total + day.paidAgorot, 0);
  const owed = data.trends.reduce((total, day) => total + day.owedAgorot, 0);
  const heardFrom = Object.entries(data.heardFrom);

  return (
    <>
      <TutorHeader section="marketing" />
    <main className={staffContent} id="workspace-content">
      <Button variant="outline" asChild className="justify-self-start"><a href="/app/dashboard">חזרה ללוח הבקרה</a></Button>
      <StaffPageHeading title="שיווק" actions={
        <nav aria-label="טווח זמן" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {[7, 30, 90].map(days => <Button key={days} variant={data.days === days ? "default" : "ghost"} asChild><a href={`?days=${days}`} aria-current={data.days === days ? "true" : undefined}>{days} ימים</a></Button>)}
        </nav>
      } />
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {totals.map(([label, value]) => <Card key={label} className="gap-2 rounded-xl p-4 sm:p-6"><dt className="text-sm leading-tight font-medium text-muted-foreground">{label}</dt><dd className="text-3xl leading-none font-bold tabular-nums">{value}</dd></Card>)}
      </dl>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="text-lg font-bold">מבקרים והזמנות לאורך זמן</h2>
          {hasActivity ? <>
            <MarketingChart data={data.trends} mode="activity" />
            <p className="text-sm text-muted-foreground">קו רציף כחול למבקרים יומיים וקו כתום מקווקו להזמנות. מבקר חוזר יכול להיספר בכמה ימים.</p>
          </> : <p className="text-muted-foreground">אין ביקורים או הזמנות בטווח הזה.</p>}
        </section>
        <section className={panel}>
          <h2 className="text-lg font-bold">תשלומים לפי תאריך החיוב</h2>
          <p className="text-sm">שולם {formatAgorot(paid)} · לתשלום {formatAgorot(owed)}</p>
          {paid || owed ? <>
            <MarketingChart data={data.trends} mode="payment" />
            <p className="text-sm text-muted-foreground">הסכומים לפי תאריך החיוב והסטטוס הנוכחי. חיובים שבוטלו אינם נכללים.</p>
          </> : <p className="text-muted-foreground">אין חיובים בטווח הזה.</p>}
        </section>
      </div>
      {(hasActivity || paid !== 0 || owed !== 0) && <details className={panel}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">הנתונים היומיים בטבלה</summary>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="הנתונים היומיים">
          <table className="w-full text-sm">
            <thead><tr>{["תאריך", "מבקרים", "הזמנות", "שולם", "לתשלום"].map(label => <th key={label} scope="col" className={tableCell}>{label}</th>)}</tr></thead>
            <tbody>{data.trends.map(day => <tr key={day.date}>
              <th scope="row" className={tableCell}><bdi>{day.date}</bdi></th>
              {[day.visitors, day.bookings, formatAgorot(day.paidAgorot), formatAgorot(day.owedAgorot)].map((value, i) => <td key={i} className={tableCell}>{value}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>}
      <details className={panel}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">איך סופרים את השלבים?</summary>
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>נתונים מאז 24.9.2026 · אירועים נשמרים 12 חודשים</p>
          <p>הזמנה נספרת לפי מועד יצירתה. שיעור נספר רק אחרי דיווח מורה ועד סוף הטווח.</p>
          <p>שיעור שני הוא השיעור המדווח השני של התלמיד/ה בכל ההיסטוריה, לפי מועד השיעור. אלו ספירות פעילות, לא אחוזי המרה של קוהורטה.</p>
        </div>
      </details>
      <section className={panel}>
        <h2 className="text-lg font-bold" id="marketing-sources">מקורות התנועה</h2>
        {data.rows.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby="marketing-sources">
          <table className="w-full text-sm">
            <caption className="sr-only">פעילות לפי מקור, קמפיין ותוכן בטווח הנבחר</caption>
            <thead><tr>{columns.map(([key, label]) => <th key={key} scope="col" className={tableCell}>{label}</th>)}</tr></thead>
            <tbody>{data.rows.map(row => <tr key={JSON.stringify([row.source, row.campaign, row.content])}>
              {columns.map(([key]) => <td key={key} className={tableCell}><bdi>{row[key] ?? (key === "source" ? "ישיר / לא מתויג" : "—")}</bdi></td>)}
            </tr>)}</tbody>
          </table>
        </div> : <p className="text-muted-foreground">אין נתוני תנועה בטווח הזה.</p>}
      </section>
      <section className={panel}>
        <h2 className="text-lg font-bold">איך שמעתם עלינו?</h2>
        {heardFrom.length ? <ul className="divide-y divide-border">{heardFrom.map(([key, value]) => <li key={key} className="flex justify-between gap-4 py-2"><bdi>{HEARD_FROM_LABELS[key] ?? key}</bdi><strong>{value}</strong></li>)}</ul> : <p className="text-muted-foreground">אין עדיין תשובות בטווח הזה.</p>}
      </section>
    </main>
    </>
  );
}
