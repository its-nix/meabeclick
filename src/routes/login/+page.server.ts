import type { GoogleAuthConfig } from '$lib/frontend-auth-contract.ts';
import { tutorGoogleEnabled, GOOGLE_ERRORS } from '$server/google-login.ts';
import type { PageServerLoad } from './$types';
export const load = ({ url }: Pick<Parameters<PageServerLoad>[0], 'url'>): GoogleAuthConfig => ({
  googleEnabled: tutorGoogleEnabled(),
  authError: GOOGLE_ERRORS[url.searchParams.get('authError') ?? ''] ?? '',
});
