import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { BRAND_LOGO_SRC } from '../../../src/lib/brand';
import quizStyles from './booking-quiz.module.css';

export function BookingShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="border-b border-border bg-card print:hidden">
        <nav className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:px-6" aria-label="ניווט הזמנה">
          <a href="/" className="flex min-h-11 items-center gap-2 font-bold">
            <img src={BRAND_LOGO_SRC} alt="" width={40} height={30} />
            מאה בקליק
          </a>
          <div className="flex items-center gap-1 sm:gap-3">
            <ThemeToggle />
            <Button asChild variant="ghost" className="min-w-11 px-2 sm:px-3">
              <a href="/" aria-label="חזרה לאתר"><ArrowRight aria-hidden="true" /><span className="hidden sm:inline">חזרה לאתר</span></a>
            </Button>
          </div>
        </nav>
      </header>
      <main id="main-content" className={`${quizStyles.page} mx-auto max-w-4xl px-4 pt-4 pb-5 sm:px-6 sm:pt-12 sm:pb-16`}>
        {children}
      </main>
    </>
  );
}

export const fieldClass = 'block min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-destructive';
export const cardClass = 'rounded-2xl border border-border bg-card p-4 shadow-paper sm:p-6';
