import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { TutorHeader } from "@/components/tutor-header";
import { Button } from "@/components/ui/button";
import { metricGroups } from "../../../../src/lib/tutor-metrics";

export const metadata: Metadata = { title: "יעדים והגדרות מדדים", robots: { index: false, follow: false } };

export default async function Metrics() {
  await backendPage<Record<string, never>>("/api/frontend/metrics");
  return (
    <>
      <TutorHeader section="marketing" />
    <main className="mx-auto grid max-w-6xl gap-6 p-4 sm:p-8">
      <Button variant="outline" asChild className="justify-self-start"><a href="/app/dashboard">חזרה ללוח הבקרה</a></Button>
      <header className="space-y-3">
        <h1 className="text-3xl font-bold sm:text-4xl">יעדים והגדרות מדדים</h1>
        <p className="text-muted-foreground">יעדי מוצר והגדרות מדידה. נתונים בפועל אינם זמינים.</p>
        <details className="rounded-xl border border-border bg-card px-4">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">זמינות ותקופות מדידה</summary>
          <div className="space-y-2 pb-4 text-sm text-muted-foreground">
            <p>טרם אושרה תמונת מצב מצרפית מסוננת לפרטיות. תאריך העדכון האחרון אינו ידוע.</p>
            <p>חלונות 30 הימים ו־24 השעות רציפים עד רגע המדידה לפי <bdi>UTC</bdi>. החודש הקלנדרי הקודם מיוחס לשעון ישראל.</p>
          </div>
        </details>
      </header>
      <nav aria-label="קבוצות מדדים" className="flex flex-wrap gap-2">
        {metricGroups.map(group => <Button variant="secondary" asChild key={group.id}><a href={`#${group.id}`}>{group.title}</a></Button>)}
      </nav>
      {metricGroups.map(group => <section className="grid scroll-mt-4 gap-3" key={group.id} id={group.id} aria-labelledby={`heading-${group.id}`}>
        <h2 className="text-xl font-bold" id={`heading-${group.id}`}>{group.title}</h2>
        <p className="text-muted-foreground">{group.description}</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {group.metrics.map(metric => <article key={metric.id} className="rounded-2xl border border-border bg-card p-4" data-availability={metric.availability}>
            <h3 className="text-lg font-bold">{metric.label}</h3>
            <dl className="my-3 space-y-2 text-sm">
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
