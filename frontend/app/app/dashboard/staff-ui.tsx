import type { ReactNode } from "react";

export const staffContent = "mx-auto grid w-full max-w-6xl gap-5 px-4 py-6 sm:gap-6 sm:px-8 sm:py-9";
export const staffPanel = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6";

export function StaffPageHeading({ title, description, eyebrow, actions }: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-4 rounded-xl border border-s-4 border-border border-s-primary bg-card px-4 py-5 sm:px-6 sm:py-6">
      <div className="min-w-0 space-y-1">
        {eyebrow && <p className="text-sm font-semibold text-primary">{eyebrow}</p>}
        <h1 className="text-3xl leading-tight font-bold [overflow-wrap:anywhere] sm:text-4xl">{title}</h1>
        {description && <p className="max-w-prose text-sm text-muted-foreground sm:text-base">{description}</p>}
      </div>
      {actions}
    </header>
  );
}
