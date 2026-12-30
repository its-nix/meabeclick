import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PAY_METHOD_NAME, PAY_METHODS } from "@/lib/shared/pay-methods";
import { cn } from "@/lib/utils";

/** One button that opens the three ways to pay; the tap on one of them sends the form. Works without JavaScript. */
export function HowPaid({ action, label, question, children }: { action: string; label: string; question: string; children: ReactNode }) {
  return (
    <details className="group open:w-full">
      <summary className={cn(buttonVariants({ variant: "outline" }), "min-h-11 cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>{label}</summary>
      <form method="post" action={action} className="mt-3 space-y-2">
        {children}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{question}</legend>
          <div className="flex flex-wrap gap-2">
            {PAY_METHODS.map(m => (
              <Button key={m} type="submit" name="method" value={m} className="min-h-11"><bdi>{PAY_METHOD_NAME[m]}</bdi></Button>
            ))}
          </div>
        </fieldset>
      </form>
    </details>
  );
}
