/**
 * Sanitized runtime identity and worker aggregates for operations/Hermes
 * oversight. This is deliberately a read-only projection of existing state
 * and status paths: it exposes no student, family, comment, prompt, token or
 * payment content, and it does not create a scheduler or orchestration layer.
 */
import { readFileSync } from 'node:fs';
import { handle } from './db.ts';

export interface SanitizedMarketingWorkerHealth {
  available: boolean;
  status: string | null;
  ready: boolean | null;
  blockerCodes: string[];
  checkedAt: string | null;
  ageSeconds: number | null;
  healthy: boolean;
  reason?: string;
}

export interface SanitizedRuntimeHealth {
  at: string;
  buildSha: string | null;
  image: string | null;
  siteUrl: string | null;
  workers: {
    nativeLesson: { enabled: boolean; intervalSeconds: number; lastCycleAt: string | null };
    learningFeedback: { enabled: boolean; intervalSeconds: number; lastCycleAt: string | null };
  };
  marketingWorker: SanitizedMarketingWorkerHealth;
  nativeLessonJobs: { byState: Record<string, number>; total: number };
}

// Module-level "last cycle" stamps. These are process-local and best-effort:
// they describe this app process only, never a claim about a canonical venture
// dispatcher.
let nativeLessonLastCycleAt: string | null = null;
let learningFeedbackLastCycleAt: string | null = null;

export function markNativeLessonWorkerCycle(at: string = new Date().toISOString()): void {
  nativeLessonLastCycleAt = at;
}

export function markLearningFeedbackWorkerCycle(at: string = new Date().toISOString()): void {
  learningFeedbackLastCycleAt = at;
}

function marketingWorkerStatePath(): string {
  return process.env.CONTENT_MACHINE_STATE?.trim() || '/state';
}

export function readMarketingWorkerHealth(now: Date = new Date()): SanitizedMarketingWorkerHealth {
  const directory = marketingWorkerStatePath();
  const path = `${directory}/worker-health.json`;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError('Expected worker health to be a JSON object');
    }
  } catch (err) {
    return {
      available: false,
      status: null,
      ready: null,
      blockerCodes: [],
      checkedAt: null,
      ageSeconds: null,
      healthy: false,
      reason: err instanceof Error ? err.name : 'unreadable',
    };
  }

  const checkedAt = typeof raw.checked_at === 'string' ? raw.checked_at : null;
  let ageSeconds: number | null = null;
  if (checkedAt) {
    const checked = Date.parse(checkedAt);
    if (!Number.isNaN(checked)) ageSeconds = Math.max(0, Math.round((now.getTime() - checked) / 1000));
  }
  const status = typeof raw.status === 'string' ? raw.status : null;
  const ready = typeof raw.ready === 'boolean' ? raw.ready : null;
  const blockerCodes = Array.isArray(raw.blocker_codes)
    ? raw.blocker_codes.filter((x): x is string => typeof x === 'string')
    : [];
  const healthy = (status === 'ok' || status === 'running') && ageSeconds !== null && ageSeconds >= 0 && ageSeconds <= 3900;

  return {
    available: true,
    status,
    ready,
    blockerCodes,
    checkedAt,
    ageSeconds,
    healthy,
  };
}

export function nativeLessonJobCounts(): { byState: Record<string, number>; total: number } {
  const byState: Record<string, number> = {};
  let total = 0;
  try {
    const rows = handle().prepare(`SELECT state, COUNT(*) AS n FROM native_lesson_jobs GROUP BY state`).all() as Array<{ state: string; n: number }>;
    for (const row of rows) {
      byState[row.state] = Number(row.n) || 0;
      total += Number(row.n) || 0;
    }
  } catch {
    // The table may not exist in a fresh or test database; report zero rather
    // than failing the whole health view.
  }
  return { byState, total };
}

export function sanitizedRuntimeHealth(now: Date = new Date()): SanitizedRuntimeHealth {
  return {
    at: now.toISOString(),
    buildSha: process.env.BUILD_SHA?.trim() || null,
    image: process.env.STAGING_IMAGE?.trim() || null,
    siteUrl: process.env.SITE_URL?.trim() || null,
    workers: {
      nativeLesson: {
        enabled: process.env.NATIVE_LESSON_AUTHORING_ENABLED === 'true',
        intervalSeconds: 30,
        lastCycleAt: nativeLessonLastCycleAt,
      },
      learningFeedback: {
        enabled: process.env.LEARNING_FEEDBACK_ENABLED === 'true',
        intervalSeconds: 300,
        lastCycleAt: learningFeedbackLastCycleAt,
      },
    },
    marketingWorker: readMarketingWorkerHealth(now),
    nativeLessonJobs: nativeLessonJobCounts(),
  };
}