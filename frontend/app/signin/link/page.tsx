import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { AuthCard } from "../../(auth)/auth-card";

// Opening this page must never use the link up: mail scanners open every link in an email.
// Only the button's POST to /signin/link/confirm signs in.
export const metadata: Metadata = {
  title: "כניסה לדף האישי",
  // The link never leaves the site. Not "no-referrer": with it browsers send "Origin: null" and postGuard refuses the button.
  referrer: "same-origin",
  robots: { index: false, follow: false },
};

export default async function SignInLink({ searchParams }: PageProps<"/signin/link">) {
  const { t } = await searchParams;
  return (
    <AuthCard title="כניסה לדף האישי">
      <p>הקישור מכניס אתכם לדף האישי בדפדפן הזה, עד שתסגרו אותו.</p>
      <form method="post" action="/signin/link/confirm">
        <input type="hidden" name="t" value={typeof t === "string" ? t : ""} />
        <Button size="lg" className="w-full" type="submit">כניסה לדף האישי</Button>
      </form>
    </AuthCard>
  );
}
