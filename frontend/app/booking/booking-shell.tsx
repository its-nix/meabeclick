import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { BRAND_LOGO_SRC } from '../../../src/lib/brand';

export function BookingShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="border-b border-border bg-card print:hidden">
        <nav className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2 sm:py-3" aria-label="ניווט הזמנה">
          <a href="/" className="flex min-h-11 items-center gap-2 font-bold">
            <img src={BRAND_LOGO_SRC} alt="" width={40} height={30} />
            מאה בקליק
          </a>
          <a href="/" className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
            <ArrowRight aria-hidden="true" className="size-4" /> חזרה לאתר
          </a>
        </nav>
      </header>
      <main id="main-content" className="mx-auto max-w-4xl px-4 pt-4 pb-5 sm:px-6 sm:pt-10 sm:pb-8">
        {children}
      </main>
    </>
  );
}

export const fieldClass = 'block min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive';
export const cardClass = 'rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6';
