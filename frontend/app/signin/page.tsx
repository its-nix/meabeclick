import type { Metadata } from "next";
import { KeyRound, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SIGN_IN_ERRORS, type SignInError } from "@/lib/server/auth/handlers";
import { AuthCard, authLink, fieldClass } from "../(auth)/auth-card";
import { GoogleMark } from "../(auth)/google-mark";

const FAMILY_TITLE = "כניסה לדף האישי", TUTOR_TITLE = "כניסה למורים";

export async function generateMetadata({ searchParams }: PageProps<"/signin">): Promise<Metadata> {
  const { as } = await searchParams;
  return { title: as === "tutor" ? TUTOR_TITLE : FAMILY_TITLE, robots: { index: false, follow: false } };
}

export default async function SignIn({ searchParams }: PageProps<"/signin">) {
  const { as, sent, error } = await searchParams;
  const message = typeof error === "string" && Object.hasOwn(SIGN_IN_ERRORS, error) ? SIGN_IN_ERRORS[error as SignInError] : null;
  if (as === "tutor") {
    return (
      <AuthCard title={TUTOR_TITLE}>
        {message && <p role="alert" className="text-destructive">{message}</p>}
        <form method="get" action="/signin/google">
          <input type="hidden" name="as" value="tutor" />
          <Button size="lg" variant="outline" className="w-full" type="submit"><GoogleMark />כניסה עם Google</Button>
        </form>
        <a className={authLink} href="/signin">{FAMILY_TITLE}</a>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={FAMILY_TITLE}>
      {message && <p role="alert" className="text-destructive">{message}</p>}
      {sent === "1" && <p role="status">אם המייל הזה רשום אצלנו, שלחנו אליו קישור כניסה. הקישור תקף ל־20 דקות.</p>}
      <form method="get" action="/signin/google">
        <input type="hidden" name="as" value="family" />
        <Button size="lg" variant="outline" className="w-full" type="submit"><GoogleMark />כניסה עם Google</Button>
      </form>
      <form method="post" action="/signin/email" className="space-y-3">
        <label htmlFor="signin-email" className="block font-semibold">המייל שנתתם בהזמנת השיעור</label>
        <input id="signin-email" name="email" type="email" autoComplete="email" required dir="ltr" className={fieldClass} />
        <Button size="lg" className="w-full" type="submit"><Mail aria-hidden="true" />שליחת קישור כניסה</Button>
      </form>
      <a className={`${authLink} gap-2`} href="/signin/google?as=tutor"><KeyRound size={17} aria-hidden="true" />{TUTOR_TITLE}</a>
    </AuthCard>
  );
}
