import { ChevronDown, ChartNoAxesColumn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { IconHeading } from "@/components/icon-badge";
import type { IncomeStudent, TutorIncome } from "@/lib/server/payments";
import { PAY_METHOD_NAME } from "@/lib/shared/pay-methods";
import { tutorDate } from "@/lib/when";
import { formatAgorot } from "../../../lib/shared/plans";
import { Filled } from "../../practice/filled";
import { TUTOR_PAGES_COPY as P } from "../pages-copy";

const MONTH = new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", month: "long", year: "numeric" });
/** '2026-12' → 'דצמבר 2026'. */
const monthName = (month: string) => MONTH.format(new Date(`${month}-01T00:00:00Z`));

function Standing({ s }: { s: IncomeStudent }) {
  if (s.owedAgorot > 0) return <Filled text={P.standingOwed} values={{ amount: formatAgorot(s.owedAgorot) }} />;
  if (s.claimedAgorot > 0) return <Filled text={P.standingClaimed} values={{ amount: formatAgorot(s.claimedAgorot) }} />;
  return <>{s.everPaid ? P.standingPaid : P.standingNone}</>;
}

/** Money received: the total, then one closed row per student that opens to their payments. */
export function Income({ income, month }: { income: TutorIncome; month: string | null }) {
  return (
    <section aria-labelledby="income" className="space-y-3">
      <IconHeading icon={ChartNoAxesColumn} id="income">{P.incomeHeading}</IconHeading>
      <form method="get" action="/tutor/payments#income" className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm font-semibold">
          <span className="block">{P.incomePeriod}</span>
          <select name="month" defaultValue={month ?? ""} className="min-h-11 rounded-xl border border-input bg-background px-3 text-base">
            <option value="">{P.incomeAllTime}</option>
            {income.months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
        <Button type="submit" variant="outline" className="min-h-11">{P.incomeShow}</Button>
      </form>
      <p className="text-lg font-bold">
        <Filled text={P.incomeTotal} values={{ period: month === null ? P.incomeAllTime : monthName(month), amount: formatAgorot(income.totalAgorot) }} />
      </p>
      {income.students.length === 0 ? <p className="text-muted-foreground">{P.incomeEmpty}</p> : (
        <Card className="gap-0 py-2">
          <CardContent className="divide-y divide-border px-4 sm:px-6">
            {income.students.map(s => (
              <details key={s.studentId} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <bdi className="block font-semibold break-words">{s.studentName}</bdi>
                    <span className="block text-sm text-muted-foreground"><Standing s={s} /></span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-semibold">
                    <bdi>{formatAgorot(s.totalAgorot)}</bdi>
                    <ChevronDown aria-hidden="true" className="size-4 text-primary group-open:rotate-180" />
                  </span>
                </summary>
                {s.payments.length === 0 ? <p className="pb-3 text-sm text-muted-foreground">{P.incomeNoneInPeriod}</p> : (
                  <ul className="space-y-2 pb-3 text-sm">
                    {s.payments.map(p => (
                      <li key={p.chargeId}>
                        <p>
                          <bdi className="font-semibold">{formatAgorot(p.amountAgorot)}</bdi> · <bdi>{p.paidOn ? tutorDate(p.paidOn) : P.dateUnknown}</bdi> · <bdi>{p.method ? PAY_METHOD_NAME[p.method] : P.methodUnknown}</bdi> · {P.paidState}
                        </p>
                        <p className="text-muted-foreground">
                          <Filled text={p.lessonCancelled ? P.lessonCancelledOn : P.lessonOn} values={{ date: tutorDate(p.lessonStart) }} />
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
