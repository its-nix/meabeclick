import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { viewHold } from "@/lib/server/booking/confirm";
import { planLabel } from "../../../lib/shared/plans";
import { AuthCard, authLink } from "../../(auth)/auth-card";

// referrer: see signin/link. "no-referrer" would make the browser hide the origin, and the confirm would be refused.
export const metadata: Metadata = { title: "לאשר את השיעור?", robots: { index: false, follow: false }, referrer: "same-origin" };

const ERRORS = {
  expired: "הבקשה הזו כבר לא בתוקף, והשעה התפנתה. אפשר לקבוע שיעור חדש.",
  taken: "השעה הזו כבר נתפסה. אפשר לקבוע שיעור בשעה אחרת.",
} as const;

/** Shows the held booking. Only the form's POST confirms it. */
export default async function ConfirmPage({ searchParams }: PageProps<"/book/confirm">) {
  const { t, error } = await searchParams;
  const token = typeof t === "string" ? t : "";
  const view = viewHold(database(), masterTree(), token, new Date());
  const problem = typeof error === "string" && Object.hasOwn(ERRORS, error) ? ERRORS[error as keyof typeof ERRORS] : null;
  if (!view || problem) {
    return (
      <AuthCard title="לאשר את השיעור?">
        <p role="alert">{problem ?? ERRORS.expired}</p>
        <a className={authLink} href="/book">קביעת שיעור</a>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="לאשר את השיעור?">
      <p><bdi>{view.when}</bdi></p>
      <p>{planLabel(view.minutes)}{view.topic ? ` · ${view.topic}` : ""}</p>
      <form method="post" action="/book/confirm/submit" className="space-y-4">
        <input type="hidden" name="t" value={token} />
        <fieldset>
          <legend className="mb-2 font-semibold">בשביל מי השיעור</legend>
          {view.students.map((s, i) => (
            <label key={s.id} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="student" value={s.id} defaultChecked={i === 0} required />
              {s.name}
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="student" value="new" defaultChecked={view.students.length === 0} required />
            תלמיד חדש
          </label>
        </fieldset>
        <Button size="lg" className="w-full" type="submit">אישור השיעור</Button>
      </form>
    </AuthCard>
  );
}
