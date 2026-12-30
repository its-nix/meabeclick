import type { Metadata } from "next";
import { CircleCheck, UsersRound, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { IconHeading } from "@/components/icon-badge";
import { database } from "@/lib/server/db";
import { tutorIncome, tutorPayments } from "@/lib/server/payments";
import { HowPaid } from "@/components/how-paid";
import { PAY_METHOD_NAME } from "@/lib/shared/pay-methods";
import { tutorDate } from "@/lib/when";
import { formatAgorot } from "../../../lib/shared/plans";
import { TUTOR_PAGES_COPY as P } from "../pages-copy";
import { requireTutor } from "../tutor";
import { Income } from "./income";

export const metadata: Metadata = { title: P.paymentsTitle, robots: { index: false, follow: false } };

const DONE: Record<string, string> = { paid: P.donePaid, "not-received": P.doneNotReceived, reopened: P.doneReopened };

/** The payments tab: claims to confirm, unpaid lessons, each student's balance, and the money received. No receipts. */
export default async function TutorPaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tutor } = await requireTutor();
  const q = await searchParams;
  const now = new Date();
  const { claimed, unpaid, balances } = tutorPayments(database(), tutor, now);
  const month = typeof q.month === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(q.month) ? q.month : null;
  const income = tutorIncome(database(), tutor, month, now);
  const done = typeof q.done === "string" && Object.hasOwn(DONE, q.done) ? DONE[q.done] : undefined;
  const charge = typeof q.charge === "string" && /^[1-9][0-9]{0,9}$/.test(q.charge) ? q.charge : null;

  return (
    <main id="main-content" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-3xl leading-tight font-extrabold">{P.paymentsTitle}</h1>
      {done && (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <p className="font-semibold">{done}</p>
          {q.done === "paid" && charge !== null && (
            <form method="post" action="/tutor/payments/settle">
              <input type="hidden" name="charge" value={charge} />
              <input type="hidden" name="outcome" value="reopen" />
              <Button size="sm" variant="outline" type="submit">{P.undoPaid}</Button>
            </form>
          )}
        </div>
      )}
      {q.error === "handled" && <p role="status" className="font-semibold text-destructive">{P.errorHandled}</p>}

      <section aria-labelledby="claimed" className="space-y-3">
        <IconHeading icon={CircleCheck} id="claimed">{P.claimedHeading}</IconHeading>
        {claimed.length === 0 ? <p className="text-muted-foreground">{P.claimedEmpty}</p> : (
          <Card className="gap-0 py-2">
            <CardContent className="divide-y divide-border px-4 sm:px-6">
              {claimed.map(r => (
                <div key={r.chargeId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <p><bdi className="font-semibold">{r.studentName}</bdi> · <bdi>{tutorDate(r.start)}</bdi> · <bdi>{formatAgorot(r.amountAgorot)}</bdi>{r.method && <> · <bdi>{PAY_METHOD_NAME[r.method]}</bdi></>}</p>
                  <div className="flex flex-wrap gap-2">
                    <form method="post" action="/tutor/payments/settle">
                      <input type="hidden" name="charge" value={r.chargeId} />
                      <input type="hidden" name="outcome" value="paid" />
                      <Button size="sm" type="submit">{P.confirmButton}</Button>
                    </form>
                    <form method="post" action="/tutor/payments/settle">
                      <input type="hidden" name="charge" value={r.chargeId} />
                      <input type="hidden" name="outcome" value="not-received" />
                      <Button size="sm" variant="outline" type="submit">{P.declineButton}</Button>
                    </form>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </section>

      <section aria-labelledby="unpaid" className="space-y-3">
        <IconHeading icon={Wallet} id="unpaid">{P.unpaidHeading}</IconHeading>
        {unpaid.length === 0 ? <p className="text-muted-foreground">{P.unpaidEmpty}</p> : (
          <Card className="gap-0 py-2">
            <CardContent className="divide-y divide-border px-4 sm:px-6">
              {unpaid.map(r => (
                <div key={r.chargeId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <p><bdi className="font-semibold">{r.studentName}</bdi> · <bdi>{tutorDate(r.start)}</bdi> · <bdi>{formatAgorot(r.amountAgorot)}</bdi></p>
                  <HowPaid action="/tutor/payments/settle" label={P.markPaidButton} question={P.markPaidQuestion}>
                    <input type="hidden" name="charge" value={r.chargeId} />
                    <input type="hidden" name="outcome" value="paid" />
                  </HowPaid>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </section>

      <section aria-labelledby="balances" className="space-y-3">
        <IconHeading icon={UsersRound} id="balances">{P.balancesHeading}</IconHeading>
        {balances.length === 0 ? <p className="text-muted-foreground">{P.balancesEmpty}</p> : (
          <Card className="overflow-x-auto px-0 py-2">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="px-4 py-2 text-start">{P.balancesStudent}</th>
                  <th scope="col" className="px-4 py-2 text-start">{P.balancesOwed}</th>
                  <th scope="col" className="px-4 py-2 text-start">{P.balancesClaimed}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {balances.map(b => (
                  <tr key={b.studentId}>
                    <td className="px-4 py-2"><a className="font-semibold text-primary underline-offset-4 hover:underline" href={`/tutor/students/${b.studentId}`}><bdi>{b.studentName}</bdi></a></td>
                    <td className="px-4 py-2"><bdi>{formatAgorot(b.owedAgorot)}</bdi></td>
                    <td className="px-4 py-2"><bdi>{formatAgorot(b.claimedAgorot)}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <Income income={income} month={month} />
    </main>
  );
}
