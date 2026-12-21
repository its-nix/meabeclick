import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The old design's section marker: a small tinted square with one icon in the primary color. Decorative, so hidden from assistive tech. */
export function IconBadge({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary", className)}>
      <Icon size={19} />
    </span>
  );
}

/** A section's h2 with its icon badge beside it. */
export function IconHeading({ icon, id, children, className }: { icon: LucideIcon; id?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className="flex items-center gap-3">
      <IconBadge icon={icon} />
      <h2 id={id} className={cn("min-w-0 text-2xl font-bold", className)}>{children}</h2>
    </div>
  );
}
