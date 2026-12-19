import type { GoogleAuthConfig } from '$lib/frontend-auth-contract.ts';
import { tutorGoogleEnabled, GOOGLE_ERRORS } from '$server/google-login.ts';
import type { RequestEvent } from '$server/runtime-responses.ts';
export const load = ({ url }: Pick<RequestEvent, 'url'>): GoogleAuthConfig => ({
  googleEnabled: tutorGoogleEnabled(),
  authError: GOOGLE_ERRORS[url.searchParams.get('authError') ?? ''] ?? '',
});
