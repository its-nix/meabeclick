import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import type { GoogleAuthConfig } from "../../../../src/lib/frontend-auth-contract";
import { tutorNames } from "../../../../src/lib/tutors";
import { AuthCard, authLink } from "../auth-card";
import { GoogleSignIn } from "../google-sign-in";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "כניסה ללוח הבקרה", robots: { index: false, follow: false } };

export default async function Login({ searchParams }: PageProps<"/login">) {
  const { authError, next } = await searchParams;
  const query = new URLSearchParams({ view: "login" });
  if (typeof authError === "string") query.set("authError", authError);
  const data = await backendPage<GoogleAuthConfig>(`/api/frontend/auth?${query}`);
  const destination = typeof next === "string" ? next : "/app/dashboard";
  return (
    <AuthCard title="לוח בקרה">
      <p className="text-muted-foreground">{tutorNames()} · שיעורים פרטיים</p>
      {data.authError && <p role="alert" className="text-destructive">{data.authError}</p>}
      {data.googleEnabled && <GoogleSignIn intent="tutor" next={destination} label="כניסה עם Google" />}
      <details className="rounded-xl border border-border p-3" open={!data.googleEnabled}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">כניסה עם סיסמה</summary>
        <PasswordForm destination={destination} />
      </details>
      <a className={authLink} href="/">חזרה לאתר</a>
    </AuthCard>
  );
}
