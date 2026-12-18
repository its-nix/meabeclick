import {
  checkEnv, checkAdminPasswordStrength, checkDataDir, checkPortalDir, checkGoogleLogin, checkLessonEngine, checkPlanTemplates,
} from './boot-checks.ts';
import { singleton } from './singleton.ts';
import { startTelemetry } from './telemetry.ts';

/** Share boot work across all requests, even if their route modules load concurrently. */
export function startServer({ dev }: { dev: boolean }) {
  return singleton(dev ? 'server-startup-dev' : 'server-startup-production', async () => {
    // Development tolerates a missing .env. In production, let checkEnv
    // report missing credentials before either auth module warns at import time.
    if (!dev) checkEnv();
    startTelemetry();

    const { validToken, COOKIE_NAME } = await import('./auth.ts');
    const { readFamilySession } = await import('./family-auth.ts');

    if (!dev) {
      checkAdminPasswordStrength();
      checkDataDir();
      checkPortalDir();
      checkGoogleLogin();
      checkLessonEngine();
      checkPlanTemplates();

      // Open and migrate SQLite before launching the jobs that rely on it.
      await import('./db.ts');

      const { adoptEnvCalendar } = await import('./tutor-settings.ts');
      adoptEnvCalendar();

      const { queueCentralSync } = await import('./central-drive/sync.ts');
      queueCentralSync();
      const { startNativeLessonWorker } = await import('./native-learning/worker.ts');
      startNativeLessonWorker();
      const { startLearningFeedbackWorker } = await import('./learning-feedback/worker.ts');
      startLearningFeedbackWorker();
      const { startStudentMemorySync } = await import('./student-memory/sync.ts');
      startStudentMemorySync();
    }

    return { validToken, COOKIE_NAME, readFamilySession };
  });
}
