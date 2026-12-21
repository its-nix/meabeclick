import type { Metadata } from "next";
import { CalendarDays, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WhatsAppButton } from "@/components/ui/whatsapp-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { IconBadge } from "@/components/icon-badge";
import { studentsForEmail } from "@/lib/server/accounts";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { whatsappUrl } from "@/lib/server/reports/whatsapp";
import { familyLessons } from "@/lib/server/views/lessons";
import { scopeLabel } from "@/lib/tree/scope-label";
import { familyWhen } from "@/lib/when";
import { BRAND_LOGO_SRC, BRAND_NAME } from "../../lib/shared/brand";
import { TUTOR_PHONE } from "../../lib/shared/contact";
import { authLink } from "../(auth)/auth-card";
import { Filled } from "../practice/filled";
import { STUDENT_COPY as C, fill } from "./copy";
import { requireFamily } from "./family";
import { StudentTabs } from "./student-tabs";

export const metadata: Metadata = { title: C.tabsLabel, robots: { index: false, follow: false } };

/** The student page's frame: who, the next lesson, WhatsApp to the tutor, the account menu and the tabs. */
export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const { session, student } = await requireFamily();
  const db = database();
  const next = familyLessons(db, masterTree(), student.id, new Date()).upcoming[0];
  const otherPages = studentsForEmail(db, session.email).length > 1;
  const canAddEmail = session.isPayer && student.emails.length === 1;

  return (
    <>
    <div className="border-b border-border bg-card [padding-block-start:env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-16 w-full max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <a href="/" className="inline-flex min-h-11 items-center gap-2 text-lg font-extrabold">
          <img src={BRAND_LOGO_SRC} alt="" width={36} height={28} className="shrink-0" />
          {BRAND_NAME}
        </a>
        <ThemeToggle />
      </div>
    </div>
    <main id="main-content" className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="text-3xl leading-tight font-extrabold"><bdi>{student.firstName} {student.lastName}</bdi></h1>
            <p className="text-muted-foreground">{scopeLabel({ grade: student.grade, levels: student.levels })}</p>
            {next && (
              <p className="flex items-center gap-2 pt-1 font-semibold">
                <IconBadge icon={CalendarDays} className="size-9" />
                <span><Filled text={C.nextLesson} values={{ familyWhen: familyWhen(next.start) }} /></span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <WhatsAppButton href={whatsappUrl(TUTOR_PHONE, fill(C.whatsappText, { firstName: student.firstName }))} label={C.whatsapp} />
            <details className="relative">
              <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-input bg-card px-4 text-sm font-bold">
                {C.accountMenu}<ChevronDown size={17} aria-hidden="true" className="text-primary" />
              </summary>
              <div className="absolute end-0 z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] space-y-2 border border-border bg-card p-4 shadow-lg">
                <p className="text-sm break-words"><Filled text={C.signedInAs} values={{ email: session.email }} /></p>
                {canAddEmail && <a className={authLink} href="/student/emails">{C.addEmailLink}</a>}
                {otherPages && <a className={authLink} href="/signin/pick">{C.switchPage}</a>}
                <form method="post" action="/signout">
                  <Button size="sm" variant="outline" type="submit">{C.signOut}</Button>
                </form>
              </div>
            </details>
          </div>
        </div>
        <StudentTabs showPayments={session.isPayer} />
      </header>
      {children}
    </main>
    </>
  );
}
