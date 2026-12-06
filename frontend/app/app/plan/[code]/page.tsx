import type { Metadata } from "next"
import { TutorHeader } from "@/components/tutor-header"
import { backendPage } from "@/lib/backend"
import { safeTutorReturn } from "../../../../../src/lib/tutor-return"
import type { PlanPageData } from "../../../../../src/lib/plan-contracts"
import { PlanEditor } from "./plan-editor"

export const metadata: Metadata = { title: "תכנית למידה", robots: { index: false, follow: false } }

export default async function PlanPage({ params, searchParams }: PageProps<"/app/plan/[code]">) {
  const [{ code }, query] = await Promise.all([params, searchParams])
  const safeCode = encodeURIComponent(code)
  const search = new URLSearchParams()
  for (const key of ["subject", "filter", "returnTo"] as const) {
    if (typeof query[key] === "string") search.set(key, query[key])
  }
  const data = await backendPage<PlanPageData>(`/api/frontend/plan/${safeCode}?${search}`)
  const returnTo = safeTutorReturn(search.get("returnTo"), "https://meabeclick.com", `/app/students/${safeCode}`)
  return <>
    <TutorHeader section="dashboard" />
    <PlanEditor key={`${code}:${data.current?.id ?? ""}`} data={data} returnTo={returnTo} />
  </>
}
