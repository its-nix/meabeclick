/**
 * A homework row made for a delivered Google Doc is shown through its Doc card,
 * never as a written task. It also only counts while that Doc can be opened:
 * a withdrawn Doc, or a parent preview without a permitted link, leaves the row
 * in place (re-approval reuses it) but out of the open/progress numbers.
 */
export function countableHomework<T extends { id: number | null }>(
  homework: readonly T[],
  nativeIds: ReadonlySet<number>,
  deliverableIds: ReadonlySet<number | null>,
): T[] {
  return homework.filter(h => h.id == null || !nativeIds.has(h.id) || deliverableIds.has(h.id));
}
