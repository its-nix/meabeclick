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
    ["סכום ששולם", <bdi className="text-lg font-bold text-primary print:text-black">{formatAgorot(data.amountAgorot)}</bdi>],
    ["תאריך התשלום", paidDateHe(data.paidAt)],
  ] as const;
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-6 sm:p-8 print:max-w-none print:p-0">
      <article className="space-y-5 rounded-xl border border-s-4 border-border border-s-primary bg-card p-5 sm:p-8 print:rounded-none print:border-0 print:bg-white print:text-black">
        <header className="space-y-1 border-b border-border pb-5">
          <p className="text-sm font-semibold text-primary print:text-black">{BUSINESS_NAME}</p>
          <h1 className="text-3xl font-bold">אישור תשלום</h1>
          <p>מספר אישור <bdi dir="ltr">{data.confirmation}</bdi></p>
        </header>
        <dl className="divide-y divide-border">
          {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-baseline gap-3 py-3"><dt className="text-muted-foreground print:text-black">{label}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd></div>)}
        </dl>
        <p className="text-sm text-muted-foreground print:text-black">מסמך זה אינו חשבונית מס. אסמכתא על התשלום לפי דין תינתן לבקשתכם, כמפורט <a className="underline" href="/terms">בתנאי השימוש</a>.</p>
        <PrintReceipt />
      </article>
    </main>
  );
}
