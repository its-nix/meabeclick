import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { Invitation } from "./invitation";

export const metadata: Metadata = { title: "כניסה לדף האישי", robots: { index: false, follow: false } };

export default async function Enter() {
  const { googleEnabled } = await backendPage<{ googleEnabled: boolean }>("/api/frontend/auth?view=enter");
  return <Invitation googleEnabled={googleEnabled} />;
}
