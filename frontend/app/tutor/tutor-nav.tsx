"use client";

import { usePathname } from "next/navigation";
import { CalendarDays, LayoutDashboard, LogOut, Wallet } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { BRAND_LOGO_SRC, BRAND_NAME } from "../../lib/shared/brand";
import { TUTOR_PAGES_COPY as P } from "./pages-copy";

const LINKS = [
  { href: "/tutor", label: P.navDashboard, Icon: LayoutDashboard },
  { href: "/tutor/payments", label: P.navPayments, Icon: Wallet },
  { href: "/tutor/calendar", label: P.navCalendar, Icon: CalendarDays },
];

/**
 * The tutor's frame: the brand and theme switch in a bar at the top, and the three places as a bottom bar on phones
 * (DESIGN.md) or a row beside the brand from 640 px. Icons sit above the label on a phone and beside it on a wide screen.
 */
export function TutorNav({ signOut }: { signOut: string }) {
  const path = usePathname();
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex min-h-16 w-full max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <a href="/" className="inline-flex min-h-11 items-center gap-2 text-base font-bold">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary">
            <img src={BRAND_LOGO_SRC} alt="" width="32" height="24" />
          </span>
          {BRAND_NAME}
        </a>
        <nav aria-label={P.navLabel}
          className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] sm:static sm:flex sm:min-w-0 sm:flex-1 sm:justify-start sm:border-t-0 sm:bg-transparent sm:pb-0">
          <div className="mx-auto flex w-full max-w-5xl items-stretch gap-1 px-2 sm:px-0">
            {LINKS.map(({ href, label, Icon }) => {
              const current = href === "/tutor" ? path === "/tutor" : path === href || path.startsWith(`${href}/`);
              return (
                <a key={href} href={href} aria-current={current ? "page" : undefined}
                  className={cn(
                    "relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-none px-1 text-center text-xs leading-tight font-bold",
                    "sm:min-h-11 sm:flex-none sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-sm",
                    current
                      ? "text-primary before:absolute before:inset-x-5 before:top-0 before:h-0.5 before:bg-primary sm:bg-primary sm:text-primary-foreground sm:before:hidden"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}>
                  <Icon aria-hidden="true" className="size-5 shrink-0 sm:size-[17px]" />{label}
                </a>
              );
            })}
            <form method="post" action="/signout" className="flex flex-1 sm:ms-auto sm:flex-none">
              <button type="submit"
                className="flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 px-1 text-center text-xs leading-tight font-bold text-muted-foreground hover:bg-accent hover:text-foreground sm:min-h-11 sm:flex-none sm:flex-row sm:gap-2 sm:rounded-full sm:px-4 sm:text-sm">
                <LogOut aria-hidden="true" className="size-5 shrink-0 scale-x-[-1] sm:size-[17px]" />{signOut}
              </button>
            </form>
          </div>
        </nav>
        <ThemeToggle />
      </div>
    </header>
  );
}
