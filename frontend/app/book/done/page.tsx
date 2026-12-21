import type { Metadata } from "next";
import { CalendarCheck } from "lucide-react";
import { AuthCard, authLink } from "../../(auth)/auth-card";

export const metadata: Metadata = { title: "השיעור נקבע", robots: { index: false, follow: false } };

export default function DonePage() {
  return (
    <AuthCard title="השיעור נקבע">
      <p role="status" className="flex items-start gap-2"><CalendarCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />השיעור נקבע. שלחנו את הפרטים למייל.</p>
      <a className={authLink} href="/student">לדף האישי</a>
    </AuthCard>
  );
}
