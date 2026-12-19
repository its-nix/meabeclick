/**
 * Where an old site link goes now. Old links live in inboxes, bookmarks and campaign posts.
 *
 * Only the public booking page keeps its query, so campaign tags survive. Every other old link drops its query:
 * old sign-in and confirmation tokens must never reach the new site's URLs. /tutor and /student send a
 * signed-out visitor on to /signin.
 */
export interface LegacyRedirect { location: string; status: 307 | 308 }

const TUTOR_PAGES = [
  /^\/app\/dashboard\/?$/, /^\/app\/students(\/|$)/, /^\/app\/report\/.+/, /^\/app\/tutor-setup/, /^\/app\/library/,
  /^\/app\/plan\/.+/, /^\/app\/metrics\/?$/, /^\/app\/marketing\/?$/, /^\/app\/quiz-content/,
  /^\/app\/native-review-activities/, /^\/app\/receipt\/.+/, /^\/login\/?$/,
];
const FAMILY_PAGES = [/^\/app\/student/, /^\/app\/parent\/?$/, /^\/portal\/?$/, /^\/enter\/?$/, /^\/onboarding\/?$/];

export function legacyRedirect(pathname: string, search: string): LegacyRedirect | null {
  if (pathname === '/booking' || pathname === '/booking/') return { location: `/book${search}`, status: 308 };
  if (pathname.startsWith('/booking/')) return { location: '/book', status: 307 };
  if (pathname === '/confirm-booking' || pathname === '/confirm-booking/') return { location: '/book', status: 307 };
  if (TUTOR_PAGES.some((p) => p.test(pathname))) return { location: '/tutor', status: 307 };
  if (FAMILY_PAGES.some((p) => p.test(pathname))) return { location: '/student', status: 307 };
  if (pathname === '/app' || pathname.startsWith('/app/')) return { location: '/signin', status: 307 };
  return null;
}
