import { ArrowRight } from "lucide-react";
import { BRAND_LOGO_SRC } from "../../lib/shared/brand";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center gap-4 px-4 py-12 sm:px-6">
      <div className="flex items-center justify-between gap-2">
        <a className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-bold text-foreground" href="/">
          <img src={BRAND_LOGO_SRC} alt="" width="40" height="30" />
          מאה בקליק
        </a>
        <a className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground" href="/">
          <ArrowRight size={16} aria-hidden="true" />חזרה לאתר
        </a>
      </div>
      <Card className="gap-5 border-t-2 border-t-primary py-6 sm:py-8">
        <CardHeader className="sm:px-8">
          <h1 className="text-3xl leading-tight font-extrabold sm:text-4xl">{title}</h1>
        </CardHeader>
        <CardContent className="space-y-5 sm:px-8">{children}</CardContent>
      </Card>
    </main>
  );
}

export const fieldClass = "min-h-12 w-full rounded-xl border border-input bg-background px-3";
export const authLink = "inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline";
