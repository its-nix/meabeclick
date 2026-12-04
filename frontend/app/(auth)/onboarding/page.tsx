import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import type { OnboardingPageData } from "../../../../src/lib/frontend-auth-contract";
import { AuthCard, authLink } from "../auth-card";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "נעים להכיר", robots: { index: false, follow: false } };

export default async function Onboarding() {
  const data = await backendPage<OnboardingPageData>("/api/frontend/auth?view=onboarding");
  return (
    <AuthCard title="נעים להכיר">
      <p className="text-muted-foreground">כמה פרטים לפתיחת הדף האישי.</p>
      <p className="break-all text-sm text-muted-foreground"><bdi dir="ltr">{data.email}</bdi></p>
      <OnboardingForm googleName={data.name} />
      <p className="text-sm text-muted-foreground">קביעת שיעור ותשלום נעשים בנפרד, כשתרצו.</p>
      <a className={authLink} href="/portal">חזרה לכניסה</a>
    </AuthCard>
  );
}
