import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { formatAgorot } from "../../../../../src/lib/plans";
import { BUSINESS_NAME, formatDateHe, paidDateHe } from "../../../../../src/lib/family-format";
import type { ReceiptPageData } from "../../../../../src/lib/frontend-tutor-contract";
import { PrintReceipt } from "./print-receipt";

export const metadata: Metadata = { title: "אישור תשלום", robots: { index: false, follow: false } };

export default async function Receipt({ params }: PageProps<"/app/receipt/[id]">) {
  const { id } = await params;
  const data = await backendPage<ReceiptPageData>(`/api/frontend/receipt/${encodeURIComponent(id)}`);
  const rows = [
    ["משלם/ת", data.payerName],
    ["תלמיד/ה", data.studentName],
    ["תאריך השיעור", formatDateHe(data.lessonDate)],
    ["סוג שיעור", data.lessonMinutes ? `${data.lessonKind} · ${data.lessonMinutes} דקות` : data.lessonKind],
    ["סכום ששולם", formatAgorot(data.amountAgorot)],
    ["תאריך התשלום", paidDateHe(data.paidAt)],
  ];
  return (
    <main className="mx-auto max-w-xl p-4 sm:p-8 print:max-w-none print:p-0">
      <article className="space-y-5 rounded-3xl border border-border bg-card p-5 sm:p-8 print:rounded-none print:border-0">
        <header className="space-y-1 border-b border-border pb-4">
          <p className="text-muted-foreground">{BUSINESS_NAME}</p>
          <h1 className="text-3xl font-bold">אישור תשלום</h1>
          <p>מספר אישור <bdi dir="ltr">{data.confirmation}</bdi></p>
        </header>
        <dl className="divide-y divide-border">
          {rows.map(([label, value]) => <div key={label} className="grid grid-cols-2 gap-3 py-3"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl>
        <p className="text-sm text-muted-foreground">מסמך זה אינו חשבונית מס. אסמכתא על התשלום לפי דין תינתן לבקשתכם, כמפורט <a className="underline" href="/terms">בתנאי השימוש</a>.</p>
        <PrintReceipt />
      </article>
    </main>
  );
}
