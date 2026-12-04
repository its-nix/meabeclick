"use client";

import { useState } from "react";
import { LayoutDashboard, Library, TrendingUp, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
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
        <div className="flex min-h-16 items-center justify-between gap-4">
          <a href="/" className="inline-flex min-h-11 items-center gap-2 font-bold">
            <img src={BRAND_LOGO_SRC} alt="" width="40" height="30" />
            מאה בקליק
          </a>
          <nav className="hidden items-center gap-1 md:flex" aria-label="ניווט ראשי">
            {routes.map(({ id, href, label, Icon }) => (
              <a key={id} href={href} aria-current={id === section ? "page" : undefined} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:text-primary">
                <Icon size={17} aria-hidden="true" />{label}
              </a>
            ))}
          </nav>
          <Button type="button" variant="ghost" size="icon" aria-label="יציאה מהחשבון" disabled={signingOut} onClick={signOut}>
            <LogOut aria-hidden="true" className="scale-x-[-1]" />
          </Button>
        </div>
        <nav className="grid grid-cols-3 gap-1 pb-2 md:hidden" aria-label="ניווט ראשי">
          {routes.map(({ id, href, label, Icon }) => (
            <a key={id} href={href} aria-current={id === section ? "page" : undefined} className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-1 text-center text-sm font-semibold hover:bg-muted aria-[current=page]:bg-secondary aria-[current=page]:text-primary">
              <Icon size={16} aria-hidden="true" className="hidden min-[360px]:block" />{label}
            </a>
          ))}
        </nav>
        {error && <p role="alert" className="pb-2 text-sm text-destructive">{error}</p>}
      </div>
    </header>
  );
}
