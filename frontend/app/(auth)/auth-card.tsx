import { ArrowRight } from "lucide-react";
import { BRAND_LOGO_SRC } from "../../lib/shared/brand";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

/** `compact` is for long forms: less air above and inside the card, so the page scrolls less. */
export function AuthCard({ title, children, compact = false }: { title: string; children: React.ReactNode; compact?: boolean }) {
  return (
    <main className={`mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 sm:px-6 ${compact ? "gap-2 py-3" : "gap-4 py-12"}`}>
      <div className="flex items-center justify-between gap-2">
        <a className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-bold text-foreground" href="/">
          <img src={BRAND_LOGO_SRC} alt="" width="40" height="30" />
          מאה בקליק
        </a>
        <a className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground" href="/">
          <ArrowRight size={16} aria-hidden="true" />חזרה לאתר
        </a>
      </div>
      <Card className={`border-t-2 border-t-primary ${compact ? "gap-3 py-4" : "gap-5 py-6 sm:py-8"}`}>
        <CardHeader className="sm:px-8">
          <h1 className={`leading-tight font-extrabold ${compact ? "text-2xl" : "text-3xl sm:text-4xl"}`}>{title}</h1>
        </CardHeader>
        <CardContent className="space-y-5 sm:px-8">{children}</CardContent>
      </Card>
    </main>
  );
}

export const fieldClass = "min-h-12 w-full rounded-xl border border-input bg-background px-3";
export const authLink = "inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline";
