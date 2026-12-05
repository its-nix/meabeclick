import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { TutorHeader } from "@/components/tutor-header";
import { Button } from "@/components/ui/button";
import { metricGroups } from "../../../../src/lib/tutor-metrics";
import { StaffPageHeading, staffContent, staffPanel } from "../dashboard/staff-ui";

export const metadata: Metadata = { title: "יעדים והגדרות מדדים", robots: { index: false, follow: false } };

export default async function Metrics() {
  await backendPage<Record<string, never>>("/api/frontend/metrics");
  return (
    <>
      <TutorHeader />
      <main className={staffContent} id="workspace-content">
        <Button variant="outline" asChild className="justify-self-start"><a href="/app/dashboard">חזרה ללוח הבקרה</a></Button>
        <StaffPageHeading title="יעדים והגדרות מדדים" description="יעדי מוצר והגדרות מדידה. נתונים בפועל אינם זמינים." />
        <details className={staffPanel}>
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">זמינות ותקופות מדידה</summary>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>טרם אושרה תמונת מצב מצרפית מסוננת לפרטיות. תאריך העדכון האחרון אינו ידוע.</p>
            <p>חלונות 30 הימים ו־24 השעות רציפים עד רגע המדידה לפי <bdi>UTC</bdi>. החודש הקלנדרי הקודם מיוחס לשעון ישראל.</p>
          </div>
        </details>
        <nav aria-label="קבוצות מדדים" className="flex flex-wrap gap-2">
          {metricGroups.map(group => <Button variant="secondary" asChild key={group.id}><a href={`#${group.id}`}>{group.title}</a></Button>)}
        </nav>
        {metricGroups.map(group => <section className="grid scroll-mt-4 gap-3" key={group.id} id={group.id} aria-labelledby={`heading-${group.id}`}>
          <h2 className="text-xl font-bold" id={`heading-${group.id}`}>{group.title}</h2>
          <p className="text-muted-foreground">{group.description}</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {group.metrics.map(metric => <article key={metric.id} className={staffPanel} data-availability={metric.availability}>
              <h3 className="text-lg font-bold">{metric.label}</h3>
              <dl className="my-3 space-y-2 text-sm [&_dt]:text-primary">
                <div><dt className="font-semibold">בפועל</dt><dd>לא ידוע · הנתון לא זמין <bdi>(UNKNOWN / NOT_AVAILABLE)</bdi></dd></div>
                {metric.target && <div><dt className="font-semibold">{metric.id === "gate" ? "סף אמינות מחייב כעת" : <>יעד · <bdi>31.03.2027</bdi></>}</dt><dd>{metric.target}</dd></div>}
                <div><dt className="font-semibold">הגדרה</dt><dd>{metric.definition}</dd></div>
                <div><dt className="font-semibold">תקופה</dt><dd>{metric.window}</dd></div>
              </dl>
              <details className="text-sm text-muted-foreground">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold">למה הנתון לא זמין?</summary>
                <p>{metric.reason}</p>
              </details>
            </article>)}
          </div>
        </section>)}
        <footer><Button variant="outline" asChild><a href="/app/marketing">לדוח השיווק</a></Button></footer>
      </main>
    </>
  );
}
