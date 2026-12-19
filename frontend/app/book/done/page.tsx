import type { Metadata } from "next";
import { AuthCard, authLink } from "../../(auth)/auth-card";

export const metadata: Metadata = { title: "השיעור נקבע", robots: { index: false, follow: false } };

export default function DonePage() {
  return (
    <AuthCard title="השיעור נקבע">
      <p role="status">השיעור נקבע. שלחנו את הפרטים למייל.</p>
      <a className={authLink} href="/student">לדף האישי</a>
    </AuthCard>
  );
}
