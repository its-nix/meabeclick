import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import type { PortalPageData } from "../../../../src/lib/frontend-auth-contract";
import { TUTOR_PHONE } from "../../../../src/lib/contact";
import { contactTutor } from "../../../../src/lib/tutors";
import { AuthCard, authLink } from "../auth-card";
import { GoogleSignIn } from "../google-sign-in";

export const metadata: Metadata = { title: "כניסה לדף האישי" };

export default async function Portal({ searchParams }: PageProps<"/portal">) {
  const { authError, expired } = await searchParams;
  const query = new URLSearchParams({ view: "portal" });
  if (typeof authError === "string") query.set("authError", authError);
  if (expired === "1") query.set("expired", expired);
  const data = await backendPage<PortalPageData>(`/api/frontend/auth?${query}`);
  return (
    <AuthCard title="כניסה לדף האישי">
      {data.expired && <p className="rounded-xl bg-secondary p-3" role="status">הקישור כבר לא תקף. היכנסו עם Google, או בקשו מהמורה קישור חדש.</p>}
      {data.authError && <p className="rounded-xl bg-secondary p-3" role="alert">{data.authError}</p>}
      {data.signedIn && <a className={authLink} href="/portal">חזרה לדף שלי</a>}
      {data.googleEnabled ? (
        <>
          <GoogleSignIn />
          <p className="text-sm text-muted-foreground">יש לכם קישור אישי מהמייל או מהוואטסאפ? פתחו אותו כדי להיכנס לדף הקיים.</p>
        </>
      ) : <p className="text-muted-foreground" role="alert">הכניסה עם Google לא זמינה כרגע. כתבו לנו ונשלח לכם קישור אישי.</p>}
      <div className="flex flex-wrap gap-x-5 border-t border-border pt-3">
        <a className={authLink} href="/booking">להזמנת שיעור</a>
        <a className={authLink} href={`https://wa.me/${TUTOR_PHONE}`} target="_blank" rel="noopener">כתבו ל{contactTutor().name}</a>
      </div>
    </AuthCard>
  );
}
