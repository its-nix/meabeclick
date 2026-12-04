import type { ReactNode } from "react";
import { PublicBrand, PublicFooter } from "./chrome";

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <>
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-2 sm:px-8">
          <PublicBrand />
          <a className="inline-flex min-h-11 items-center gap-2 text-sm hover:underline" href="/">
            <span aria-hidden="true">→</span> חזרה לאתר
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10 leading-relaxed sm:px-8 sm:py-14">
        <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
        <p className="mt-4 border-b border-border pb-7 text-lg text-muted-foreground">{intro}</p>
        <div className="space-y-3 break-words [&_a]:underline [&_bdi]:whitespace-nowrap [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:mt-4 [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:ps-7">
          {children}
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
