"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { STUDENT_COPY as C } from "./copy";

const tab = "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-bold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The page's four tabs. The payments tab is rendered only for the payer's session. */
export function StudentTabs({ showPayments }: { showPayments: boolean }) {
  const path = usePathname();
  const link = (href: string, label: string) => {
    const current = href === "/student" ? path === "/student" : path === href || path.startsWith(`${href}/`);
    return (
      <a key={href} href={href} aria-current={current ? "page" : undefined}
        className={cn(tab, current ? "bg-primary text-primary-foreground" : "border border-input bg-card hover:bg-accent")}>
        {label}
      </a>
    );
  };
  return (
    <nav aria-label={C.tabsLabel} className="flex gap-1 overflow-x-auto pb-1">
      {link("/student", C.tabMap)}
      {link("/student/practice", C.tabPractice)}
      {link("/student/lessons", C.tabLessons)}
      {showPayments && link("/student/payments", C.tabPayments)}
    </nav>
  );
}
