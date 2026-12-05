import { notFound } from "next/navigation";
import { TutorHeader } from "@/components/tutor-header";
import { backendPage } from "@/lib/backend";
import type { TutorDashboard } from "../../../../../src/lib/tutor-dashboard-frontend";
import { StudentRecord } from "./student-record";

type PageProps = { params: Promise<{ code: string }>; searchParams: Promise<{ tab?: string }> };

export default async function StudentRecordPage({ params, searchParams }: PageProps) {
  const [{ code }, { tab }] = await Promise.all([params, searchParams]);
  const query = new URLSearchParams({ student: code });
  if (tab) query.set("tab", tab);
  const dashboard = await backendPage<TutorDashboard>(`/api/frontend/dashboard?${query}`);
  const { detail, students } = dashboard;
  if (!detail || !students[0]) notFound();

  return (
    <>
      <TutorHeader section="dashboard" />
      <StudentRecord dashboard={dashboard} detail={detail} student={students[0]} tab={tab} showLegacyLink={!process.env.MEABECLICK_NEXT_API_ENTRY} />
    </>
  );
}
