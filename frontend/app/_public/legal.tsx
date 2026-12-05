import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { PublicBrand, PublicFooter } from "./chrome";

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex min-h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-8 lg:px-10">
          <PublicBrand />
          <div className="flex items-center gap-1 sm:gap-3">
            <ThemeToggle />
            <a className={buttonVariants({ variant: "ghost", className: "min-w-11 px-2 sm:px-3" })} href="/" aria-label="חזרה לאתר">
              <ArrowRight aria-hidden="true" /><span className="hidden sm:inline">חזרה לאתר</span>
            </a>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 leading-relaxed sm:px-8 sm:py-14">
        <article className="rounded-2xl border border-border bg-card px-5 py-6 sm:p-10">
          <h1 className="text-3xl font-extrabold leading-tight sm:text-5xl">{title}</h1>
          <p className="mt-4 border-b border-border pb-6 text-lg text-muted-foreground">{intro}</p>
          <div className="mt-6 space-y-3 wrap-break-word [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_bdi]:whitespace-nowrap [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mt-4 [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:ps-7">
            {children}
          </div>
        </article>
      </main>
      <PublicFooter />
    </>
  );
}
