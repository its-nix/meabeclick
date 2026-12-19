"use client";

import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { TUTOR_PAGES_COPY as P } from "./pages-copy";

const LINKS = [
  { href: "/tutor", label: P.navDashboard },
  { href: "/tutor/payments", label: P.navPayments },
  { href: "/tutor/calendar", label: P.navCalendar },
];

/** The tutor's places: a bottom bar on phones (DESIGN.md), a row at the top from 640 px. */
export function TutorNav({ signOut }: { signOut: string }) {
  const path = usePathname();
  return (
    <nav aria-label={P.navLabel}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] sm:static sm:border-t-0 sm:border-b sm:bg-transparent sm:pb-0">
      <div className="mx-auto flex w-full max-w-5xl items-stretch gap-1 px-2 sm:px-6 sm:py-2">
        {LINKS.map(l => {
          const current = l.href === "/tutor" ? path === "/tutor" : path === l.href || path.startsWith(`${l.href}/`);
          return (
            <a key={l.href} href={l.href} aria-current={current ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-1 items-center justify-center rounded-none px-2 text-center text-sm font-bold sm:min-h-11 sm:flex-none sm:rounded-full sm:px-4",
                current ? "text-primary underline underline-offset-8 sm:bg-primary sm:text-primary-foreground sm:no-underline" : "hover:bg-accent",
              )}>
              {l.label}
            </a>
          );
        })}
        <form method="post" action="/signout" className="flex flex-1 items-center justify-center sm:ms-auto sm:flex-none">
          <Button size="sm" variant="ghost" type="submit">{signOut}</Button>
        </form>
      </div>
    </nav>
  );
}
