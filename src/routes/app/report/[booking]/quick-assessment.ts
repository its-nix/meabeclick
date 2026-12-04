import type { SkillStatus } from '../../../../lib/plan-status.ts';

/**
 * The report form's two quick choices, as statuses from the plan's existing
 * vocabulary. Understood in a tutored lesson is "done with help", never
 * independent; needing more practice is the flag that pulls the skill back
 * into the next lesson and does not satisfy a prerequisite.
 */
export const QUICK_ASSESSMENT = {
  understood: 'with_help',
  practice: 'needs_review',
} as const satisfies Record<string, SkillStatus>;

export const QUICK_LABEL: Record<keyof typeof QUICK_ASSESSMENT, string> = {
  understood: 'הבין/ה',
  practice: 'צריך עוד תרגול',
};
