/** Browser and server clients use these JSON contracts without importing SvelteKit. */
export type GoogleAuthConfig = { googleEnabled: boolean; authError: string };
export type PortalPageData = GoogleAuthConfig & { signedIn: boolean; expired: boolean };
export type OnboardingPageData = { name: string; email: string };
export type InvitationPreview = {
  valid: true;
  studentName: string | null;
  kind: 'student' | 'account';
  previewDestination: string | null;
};
export type InvitationRedemption = { ok: true; destination: string };
