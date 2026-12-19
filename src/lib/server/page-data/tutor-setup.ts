/**
 * The page a setup link opens. Opening it changes nothing — WhatsApp's link
 * preview fetches it before the tutor does — so only the button acts.
 */
import type { TutorSetupData } from '$lib/frontend-tutor-contract.ts';
import { teacherForCode } from '$server/tutor-setup.ts';
import { webClientFromEnv } from '$server/google-meet-setup.ts';
import type { RequestEvent } from '$server/runtime-responses.ts';

export const load = ({ params, url }: Pick<RequestEvent<{ code: string }>, 'params' | 'url'>): TutorSetupData => {
  const teacher = teacherForCode(params.code);
  if (!teacher) return { state: 'expired' as const };
  if (!webClientFromEnv()) return { state: 'off' as const, name: teacher.name };
  const e = url.searchParams.get('e');
  return {
    state: 'ready' as const,
    name: teacher.name,
    start: `/api/tutor-setup/start?code=${params.code}`,
    hasRoom: !!teacher.meet_url,
    problem: e === 'denied' || e === 'google' || e === 'scope' ? e : null,
  };
};
