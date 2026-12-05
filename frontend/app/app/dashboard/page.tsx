import type { Metadata } from "next";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { TutorDashboard } from "../../../../src/lib/tutor-dashboard-frontend";
import { DashboardWorkspace } from "./workspace";

export const metadata: Metadata = { title: "לוח בקרה" };

export default async function DashboardPage() {
  const dashboard = await backendPage<TutorDashboard>("/api/frontend/dashboard");

  return (
    <>
      <TutorHeader section="dashboard" />
      <DashboardWorkspace dashboard={dashboard} showLegacyLink={!process.env.MEABECLICK_NEXT_API_ENTRY} />
    </>
  );
}
