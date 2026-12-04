import { redirect } from "next/navigation"
import { backendFetch } from "@/lib/backend"
import type { FamilyPortal, FamilyUpcomingBookings } from "../../src/lib/family-frontend"

type FamilySearch = Record<string, string | string[] | undefined>

export function familyQuery(search: FamilySearch) {
  const result = new URLSearchParams()
  for (const [name, value] of Object.entries(search)) {
    if (Array.isArray(value)) {
      for (const item of value) result.append(name, item)
    } else if (value !== undefined) {
      result.set(name, value)
    }
  }
  return result.toString()
}

export async function familyPortal(code: string, parent = false): Promise<FamilyPortal | null> {
  const response = await backendFetch(`/api/portal/${encodeURIComponent(code)}${parent ? "?kind=parent" : ""}`).catch(() => null)
  if (response?.status === 401) redirect("/portal")
  return response?.ok ? response.json() : null
}

export async function familyBookings(): Promise<FamilyUpcomingBookings["bookings"] | null> {
  const response = await backendFetch("/api/bookings").catch(() => null)
  if (!response?.ok) return null
  const result: FamilyUpcomingBookings = await response.json()
  return result.bookings
}
