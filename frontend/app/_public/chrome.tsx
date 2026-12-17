import { BRAND_LOGO_SRC } from "../../../src/lib/brand";

export function PublicBrand() {
  return (
    <a href="/" className="inline-flex min-h-11 shrink-0 items-center gap-2.5 font-extrabold">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-secondary">
        <img src={BRAND_LOGO_SRC} alt="" width="30" height="23" />
      </span>
      <span>מאה בקליק</span>
    </a>
  );
}

export function PublicFooter() {
  return (
    <footer id="footer" className="border-y border-border bg-card">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-1 px-4 py-4 sm:px-8 lg:px-10">
        <PublicBrand />
        <nav className="flex flex-wrap gap-x-6 text-sm font-medium" aria-label="קישורים">
          <a className="inline-flex min-h-11 items-center underline-offset-4 hover:text-primary hover:underline" href="/terms">תקנון</a>
          <a className="inline-flex min-h-11 items-center underline-offset-4 hover:text-primary hover:underline" href="/privacy">מדיניות פרטיות</a>
          <a className="inline-flex min-h-11 items-center underline-offset-4 hover:text-primary hover:underline" href="/feedback">משוב</a>
        </nav>
        <span className="text-sm text-muted-foreground">© {new Date().getFullYear()} מאה בקליק</span>
      </div>
    </footer>
  );
}
