import { BRAND_LOGO_SRC } from "../../../src/lib/brand";

export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,var(--secondary),transparent_60%)] p-4">
      <section className="w-full max-w-md space-y-5 rounded-3xl border border-border bg-card p-6 shadow-xl shadow-slate-900/5 sm:p-8">
        <a className="inline-flex min-h-11 items-center gap-2 rounded-lg font-bold" href="/">
          <img src={BRAND_LOGO_SRC} alt="" width="40" height="30" />
          מאה בקליק
        </a>
        <h1 className="text-2xl leading-tight font-extrabold sm:text-3xl">{title}</h1>
        {children}
      </section>
    </main>
  );
}

export const fieldClass = "min-h-12 w-full rounded-xl border border-input bg-background px-3";
export const authLink = "inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline";
