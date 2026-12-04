import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { observeRequest, startTelemetry } from '$server/telemetry.ts';
import { checkEnv, checkDataDir, checkPortalDir, checkGoogleLogin, checkLessonEngine, checkPlanTemplates } from '$server/boot-checks.ts';

// Boot checks apply in production only. `npm run dev` must stay usable for
// a developer without a full .env — every module these checks cover
// (auth.ts, paths.ts) already degrades gracefully on its own
// (a warned, random session secret; DATA_DIR falling back to ./data), which
// is exactly the dev-friendly behavior this guard preserves. This is a
// deliberate, visible choice (not a silent skip): `dev` is SvelteKit's own
// build-time flag — false for both `npm run build`'s output and the
// characterization harness's `TARGET=sveltekit` runs, so the checks still
// fire for anything that matters.
//
// checkEnv() runs here, BEFORE auth.ts is imported below, on purpose.
// auth.ts warns unconditionally at module load ("ADMIN_PASSWORD is not
// set...", "SESSION_SECRET is not set...") the moment it's imported. If
// auth.ts were a static import at the top of this file (as it originally
// was), those two lines would print immediately before checkEnv() throws
// over the SAME missing variable: contradictory lines about one problem. ES modules fully evaluate every static import
// (side effects included) before the importing module's own body runs, in
// the order the imports are written, so no amount of reordering import
// STATEMENTS fixes this — only deferring the import itself does. Hence the
// dynamic `await import(...)` below.
if (!dev) checkEnv();
startTelemetry();

const { validToken, COOKIE_NAME } = await import('$server/auth.ts');

// Imported dynamically for the same reason as auth.ts above: it warns at
// module load when SESSION_SECRET is missing, and that warning must not
// print before checkEnv() has had its chance to throw over the same
// variable.
const { readFamilySession } = await import('$server/family-auth.ts');

if (!dev) {
  checkDataDir();
  checkPortalDir();
  checkGoogleLogin();
  checkLessonEngine();
  checkPlanTemplates();

  // Force db.ts to initialise at boot, so a failed migration crashes the
  // process here instead of letting it bind the port and 500 every
  // database-backed route for the rest of its life.
  await import('$server/db.ts');

  // Migration 029: the default tutor's row takes over CALENDAR_ID and
  // CALENDAR_ICS_URLS, once (tutor-settings.ts). After that nothing reads them.
  const { adoptEnvCalendar } = await import('$server/tutor-settings.ts');
  adoptEnvCalendar();

  const {queueCentralSync}=await import('$server/central-drive/sync.ts');
  queueCentralSync();
  const {startNativeLessonWorker}=await import('$server/native-learning/worker.ts');
  startNativeLessonWorker();
  const {startLearningFeedbackWorker}=await import('$server/learning-feedback/worker.ts');
  startLearningFeedbackWorker();
  const {startStudentMemorySync}=await import('$server/student-memory/sync.ts');
  startStudentMemorySync();
}

const { PERMISSIONS_POLICY } = await import('$server/document-policy.ts');

export const handle: Handle = ({ event, resolve }) => observeRequest(event.route.id, event.request, async () => {
  event.locals.tutor = validToken(event.cookies.get(COOKIE_NAME) ?? null);
  event.locals.authenticated = event.locals.tutor !== null;
  event.locals.family = readFamilySession(event.cookies);
  const response = await resolve(event);
  // Every response, pages and API alike. The Content-Security-Policy is
  // NOT set here: SvelteKit adds it per page with the hydration script's
  // nonce (vite.config.ts), and the two document endpoints set their own.
  response.headers.set('Permissions-Policy', PERMISSIONS_POLICY);
  return response;
});
