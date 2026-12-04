import { BRAND_LOGO_SRC } from "../../../src/lib/brand";

export function PublicBrand() {
  return (
    <a href="/" className="inline-flex min-h-11 shrink-0 items-center gap-2 font-bold">
      <img src={BRAND_LOGO_SRC} alt="" width="40" height="30" />
      <span>מאה בקליק</span>
    </a>
  );
}

export function PublicFooter() {
  return (
    <footer id="footer" className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-6 sm:px-8">
        <span className="text-sm text-muted-foreground">מאה בקליק © 2026</span>
        <nav className="flex gap-5 text-sm" aria-label="מסמכים משפטיים">
          <a className="inline-flex min-h-11 items-center hover:underline" href="/terms">תקנון</a>
          <a className="inline-flex min-h-11 items-center hover:underline" href="/privacy">מדיניות פרטיות</a>
        </nav>
      </div>
    </footer>
  );
}
