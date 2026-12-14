/**
 * Migration 087 — where a tutor's bookable hours come from.
 *
 * `teachers.availability_source`: 'hours' = the weekly "שעות הוראה" template
 * (`teaching_hours`, as always); 'calendar' = events tagged `זמין להוראה` in
 * the tutor's own Google Calendar. A tutor chooses; nothing switches them.
 *
 * Every existing tutor stays on 'hours', so booking is unchanged until one
 * of them opts in. Switching modes never clears `teaching_hours`: going back
 * to 'hours' finds the template exactly as it was left.
 * See docs/superpowers/specs/2026-12-14-calendar-availability-design.md.
 */
export const sql = `
ALTER TABLE teachers ADD COLUMN availability_source TEXT NOT NULL DEFAULT 'hours'
  CHECK (availability_source IN ('hours', 'calendar'));
`;
