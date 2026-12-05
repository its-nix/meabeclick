"use client";

import { useState } from "react";
import { LayoutDashboard, Library, TrendingUp, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { BRAND_LOGO_SRC } from "../../src/lib/brand";

const routes = [
  { id: "dashboard", label: "לוח בקרה", href: "/app/dashboard", Icon: LayoutDashboard },
  { id: "library", label: "ספריית תוכן", href: "/app/library", Icon: Library },
  { id: "marketing", label: "שיווק", href: "/app/marketing", Icon: TrendingUp },
] as const;

export function TutorHeader({ section }: { section?: typeof routes[number]["id"] }) {
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      const response = await fetch("/api/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      window.location.assign("/");
    } catch {
      setError("לא הצלחנו לצאת מהחשבון. נסו שוב.");
      setSigningOut(false);
    }
  }

  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto max-w-6xl px-4 sm:px-8">
        <div className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 md:grid-cols-[auto_minmax(0,1fr)_auto]">
          <a href="/" className="inline-flex min-h-11 w-fit items-center gap-2 text-base font-bold">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary">
              <img src={BRAND_LOGO_SRC} alt="" width="32" height="24" />
            </span>
            מאה בקליק
          </a>
          <nav className="col-span-2 row-start-2 grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 md:col-span-1 md:row-start-auto md:flex md:justify-self-center" aria-label="ניווט ראשי">
            {routes.map(({ id, href, label, Icon }) => (
              <a key={id} href={href} aria-current={id === section ? "page" : undefined} className="flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-md px-1 text-center text-sm leading-tight font-semibold text-muted-foreground hover:bg-card hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-primary aria-[current=page]:ring-1 aria-[current=page]:ring-border sm:px-3">
                <Icon size={17} className="hidden shrink-0 min-[360px]:block" aria-hidden="true" />{label}
              </a>
            ))}
          </nav>
          <div className="col-start-2 row-start-1 flex items-center gap-1 md:col-start-3">
            <ThemeToggle />
            <Button type="button" variant="ghost" size="icon" className="text-muted-foreground" aria-label="יציאה מהחשבון" disabled={signingOut} onClick={signOut}>
              <LogOut aria-hidden="true" className="scale-x-[-1]" />
            </Button>
          </div>
        </div>
        {error && <p role="alert" className="pb-2 text-sm text-destructive">{error}</p>}
      </div>
    </header>
  );
}
