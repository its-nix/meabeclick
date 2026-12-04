import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { DriveConnectionData } from "../../../../../src/lib/frontend-tutor-contract";
import { DriveSync } from "./drive-sync";

export const metadata: Metadata = { title: "חיבור Google ללמידה", robots: { index: false, follow: false }, referrer: "same-origin" };

export default async function Connection({ searchParams }: PageProps<"/app/library/connection">) {
  const { connectionError } = await searchParams;
  const query = new URLSearchParams(typeof connectionError === "string" ? { connectionError } : {});
  const data = await backendPage<DriveConnectionData>(`/api/frontend/library/connection?${query}`);
  const checkedAt = data.status?.checkedAt;
  const verified = data.status?.state === "verified";

  return <>
    <TutorHeader section="library" />
    <main className="mx-auto grid max-w-4xl gap-5 p-4 sm:p-8" id="workspace-content">
      <Button asChild variant="outline" className="justify-self-start"><a href="/app/library">חזרה למרחב ההוראה</a></Button>
      <h1 className="text-3xl font-bold">מרחב הלמידה ב־Google</h1>
      {data.message && <div className="rounded-xl bg-secondary p-4" role="alert">
        <p>{data.message}</p>
        {data.apiSetupUrl && <a className="underline" href={data.apiSetupUrl} target="_blank" rel="noopener noreferrer">הגדרות Google Drive API בפרויקט האתר</a>}
      </div>}
      <section className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-6">
        {!data.configured ? <>
          <h2 className="text-xl font-semibold">החיבור עדיין לא הוגדר</h2>
          <p>מרחב הלמידה כבר נוצר ב־Drive. חיבור האתר זמין אחרי השלמת ההגדרות בשרת.</p>
        </> : <>
          <h2 className="text-xl font-semibold">{verified ? "מרחב הלמידה עבר בדיקה" : data.status?.state === "failed" ? "החיבור צריך בדיקה מחדש" : "מחברים את מרחב הלמידה"}</h2>
          <p><bdi dir="ltr">{data.account}</bdi></p>
          {checkedAt ? <p>הבדיקה האחרונה <bdi>{new Date(checkedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "medium", timeStyle: "short" })}</bdi>. {verified ? "החשבון, הבעלות והגישה לתיקייה אומתו." : "בדקו שוב או התחברו מחדש."}</p> :
            <p>בחלון Google פתחו את <bdi>MeaBeclick → הוראה</bdi> ובחרו בתיקייה ״הוראה״. החיבור מסנכרן פרופילים, רישום וחומרי למידה.</p>}
          <div className="flex flex-wrap gap-2">
            <form method="POST" action="/app/library/connection?/connect"><Button type="submit">{checkedAt ? "חיבור מחדש עם Google" : "חיבור עם Google"}</Button></form>
            {checkedAt && <form method="POST" action="/app/library/connection?/verify"><Button variant="outline" type="submit">בדיקת החיבור עכשיו</Button></form>}
          </div>
          <details>
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">מה מחברים?</summary>
            <p>הגישה מוגבלת לתיקייה שנבחרה ולקבצים שהאתר יוצר.</p>
            <ul className="list-disc ps-6">{data.files.map(file => <li key={file.id}><bdi>{file.name}</bdi></li>)}</ul>
          </details>
        </>}
      </section>
      {checkedAt && <DriveSync initial={data.sync} />}
      <section className="grid gap-2 rounded-2xl border border-border p-4 sm:p-6">
        <h2 className="text-xl font-semibold">מה נשמר במרחב המרכזי?</h2>
        <p>מצגות, גרסאות, שיעורי בית, משחקים ונתוני למידה. גיליון הרישום מרכז קישורים לחומרים ולהתקדמות.</p>
        <p>לשוניות האתר מתעדכנות אוטומטית. הערות חופשיות שומרים בפרופיל או בלשונית נפרדת. אפשר להשהות סנכרון בלי למחוק חומרים.</p>
      </section>
    </main>
  </>;
}
