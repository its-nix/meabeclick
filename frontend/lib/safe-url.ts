/** Links that come back from the backend (Meet rooms, Drive files, slides) are
 * only followed when they are plain https URLs. `javascript:` and `data:` URLs
 * render as a dead link instead of running. */
export function safeHttpsUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}
