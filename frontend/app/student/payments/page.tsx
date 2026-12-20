import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { database } from "@/lib/server/db";
import { familyCharges, type FamilyCharge } from "@/lib/server/payments";
import { familyDay } from "@/lib/when";
import { PAYBOX_LINK } from "../../../lib/shared/contact";
import { formatAgorot, planLabel } from "../../../lib/shared/plans";
import { Filled } from "../../practice/filled";
import { STUDENT_COPY as C } from "../copy";
import { requireFamily } from "../family";

export const metadata: Metadata = { title: C.paymentsHeading, robots: { index: false, follow: false } };

const STATE: Record<FamilyCharge["state"], string> = {
  later: C.stateLater, owed: C.stateOwed, claimed: C.stateClaimed, paid: C.statePaid,
};

/** The payments tab: only for the payer's session. A child's session gets a 404 before any charge is read. */
export default async function StudentPayments({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session, student } = await requireFamily();
  if (!session.isPayer) notFound();
  const { items, dueAgorot } = familyCharges(database(), student.id, new Date());
  const q = await searchParams;

  return (
    <section aria-labelledby="payments-heading" className="space-y-4">
      <h2 id="payments-heading" className="text-2xl font-bold">{C.paymentsHeading}</h2>
      {q.claimed === "1" && <p role="status" className="font-semibold">{C.claimed}</p>}
      {q.error === "claim" && <p role="status" className="font-semibold text-destructive">{C.claimError}</p>}
      <Card className="gap-3 px-4 py-4">
        <p className="text-lg font-bold">
          {dueAgorot > 0 ? <Filled text={C.due} values={{ amount: formatAgorot(dueAgorot) }} /> : C.nothingDue}
        </p>
        <a className={buttonVariants({ size: "lg" })} href={PAYBOX_LINK} target="_blank" rel="noopener noreferrer">{C.payboxButton}</a>
        <p className="text-sm text-muted-foreground">{C.payboxHint}</p>
      </Card>
      {items.length === 0 ? <p className="text-muted-foreground">{C.paymentsEmpty}</p> : (
        <ul className="space-y-2">
          {items.map(i => (
            <li key={i.chargeId}>
              <Card className="flex-row flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">{familyDay(i.start)}</p>
                  <p className="text-sm text-muted-foreground"><bdi>{planLabel(i.minutes)}</bdi></p>
                  <p className="text-sm"><bdi className="font-semibold">{formatAgorot(i.amountAgorot)}</bdi> · {STATE[i.state]}</p>
                  {i.declined && <p className="text-sm font-semibold text-destructive">{C.declined}</p>}
                </div>
                {i.state === "owed" && (
                  <form method="post" action="/student/payments/claim">
                    <input type="hidden" name="charge" value={i.chargeId} />
                    <Button type="submit" variant="outline">{C.claimButton}</Button>
                  </form>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
