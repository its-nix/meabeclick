import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { authLink, fieldClass } from "../../(auth)/auth-card";
import { EMAIL_ERRORS, STUDENT_COPY as C } from "../copy";
import { requireFamily } from "../family";

export const metadata: Metadata = { title: C.emailsTitle, robots: { index: false, follow: false } };

/** The payer adds a second email (ruling R16). Nothing is emailed; the new email signs in from now on. */
export default async function StudentEmails({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { session, student } = await requireFamily();
  if (!session.isPayer) redirect("/student");
  const q = await searchParams;
  const error = typeof q.error === "string" && Object.hasOwn(EMAIL_ERRORS, q.error) ? EMAIL_ERRORS[q.error as keyof typeof EMAIL_ERRORS] : undefined;

  return (
    <section aria-labelledby="emails-heading" className="max-w-xl space-y-4">
      <h2 id="emails-heading" className="text-2xl font-bold">{C.emailsTitle}</h2>
      <p>{C.emailsIntro}</p>
      {q.added === "1" && <p role="status" className="font-semibold">{C.emailAdded}</p>}
      {error && <p role="status" className="font-semibold text-destructive">{error}</p>}
      <Card className="gap-2 px-4 py-4">
        <p className="font-semibold">{C.emailsList}</p>
        <ul className="space-y-1">
          {student.emails.map(e => <li key={e.email}><bdi dir="ltr">{e.email}</bdi></li>)}
        </ul>
      </Card>
      {student.emails.length < 2 ? (
        <form method="post" action="/student/emails/add" className="space-y-3">
          <label htmlFor="email" className="block font-semibold">{C.emailLabel}</label>
          <input id="email" name="email" type="email" autoComplete="email" required dir="ltr" className={fieldClass} />
          <Button type="submit" size="lg">{C.addEmailButton}</Button>
        </form>
      ) : <p>{C.emailsFull}</p>}
      <a className={authLink} href="/student">{C.back}</a>
    </section>
  );
}
