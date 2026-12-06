/**
 * Rendered with a form that stays locked until React hydrates. Hydration removes
 * it; if the page's script never loads, CSS reveals it after a few seconds, so the
 * visitor is not left with disabled controls and no explanation.
 */
export function HydrationNotice({ locked }: { locked: boolean }) {
  if (!locked) return null;
  return (
    <p role="status" className="hydration-notice rounded-xl bg-secondary p-3 text-sm">
      הדף עדיין נטען. אם הטופס לא נפתח לעריכה, רעננו את הדף.
    </p>
  );
}
