/**
 * Sanitized runtime identity and worker aggregates for operations/Hermes
 * oversight. This is deliberately a read-only projection of existing state
 * and status paths: it exposes no student, family, comment, prompt, token or
 * payment content, and it does not create a scheduler or orchestration layer.
 */
import { openSync, closeSync, readSync, fstatSync, constants } from 'node:fs';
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
    nativeLesson: { enabled: boolean; intervalSeconds: number; lastQueueRequestedAt: string | null };
    learningFeedback: { enabled: boolean; intervalSeconds: number; lastQueueRequestedAt: string | null };
  };
  marketingWorker: SanitizedMarketingWorkerHealth;
  nativeLessonJobs: { available: boolean; byState: Record<string, number> | null; total: number | null; leaseExpired: number | null };
  questionnaires: { skipped:number; model:number; fallback:number; engineFallback:number; stalled:number } | null;
}

// Process-local timer queue requests, including disabled/busy workers.
// These do not establish work started, completed, or made progress.
let nativeLessonLastQueueRequestedAt: string | null = null;
let learningFeedbackLastQueueRequestedAt: string | null = null;

function safeStamp(at: string): string | null {
  const time = at.length <= 40 ? Date.parse(at) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function markNativeLessonWorkerRequest(at: string = new Date().toISOString()): void {
  nativeLessonLastQueueRequestedAt = safeStamp(at);
}

export function markLearningFeedbackWorkerRequest(at: string = new Date().toISOString()): void {
  learningFeedbackLastQueueRequestedAt = safeStamp(at);
}

function marketingWorkerStatePath(): string {
  return process.env.CONTENT_MACHINE_HEALTH_DIR?.trim() || '/run/content-machine-health';
}

// Existing worker entry points mark queue requests, not completed work.
export const markNativeLessonWorkerCycle = markNativeLessonWorkerRequest;
export const markLearningFeedbackWorkerCycle = markLearningFeedbackWorkerRequest;

export function readMarketingWorkerHealth(now: Date = new Date()): SanitizedMarketingWorkerHealth {
  const directory = marketingWorkerStatePath();
  const path = `${directory}/worker-health.json`;
  const unavailable: SanitizedMarketingWorkerHealth = {
    available: false, status: null, ready: null, blockerCodes: [],
    checkedAt: null, ageSeconds: null, healthy: false, reason: 'unavailable',
  };
  let raw: Record<string, unknown>;
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) throw new Error();
    const buffer = Buffer.alloc(4097);
    let length = 0;
    while (length < buffer.length) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (!n) break;
      length += n;
    }
    if (length > 4096) throw new Error();
    raw = JSON.parse(buffer.subarray(0, length).toString('utf8'));
    if (!raw || Array.isArray(raw) || typeof raw !== 'object' ||
        typeof raw.checked_at !== 'string' || typeof raw.status !== 'string') throw new Error();
  } catch {
    return unavailable;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  const stamp = String(raw.checked_at);
  const checked = stamp.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(stamp) ? Date.parse(stamp) : NaN;
  const validTime = Number.isFinite(checked) && checked <= now.getTime();
  if (!validTime) return unavailable;
  const checkedAt = validTime ? new Date(checked).toISOString() : null;
  const ageSeconds = validTime ? Math.floor((now.getTime() - checked) / 1000) : null;
  const status = ['ok', 'running', 'error'].includes(String(raw.status)) ? String(raw.status) : null;
  const ready = status === 'ok' && ageSeconds !== null && ageSeconds <= 3900 && typeof raw.ready === 'boolean' ? raw.ready : null;
  const allowedCodes = new Set(['approval_missing', 'asset_store_unavailable', 'buffer_delivery_failed', 'buffer_delivery_unverified', 'buffer_rate_limited', 'calendar_sync_failed', 'content_review_failed', 'daily_calendar_gaps', 'destination_mismatch', 'document_sync_failed', 'feedback_refresh_failed', 'feedback_sync_failed', 'fresh_catalog_required', 'google_auth_or_sync', 'google_credentials_missing', 'learning_review_held', 'owner_review_unavailable', 'paused', 'planner_attention', 'post_status_sync_failed', 'preparation_attention', 'preparation_failed', 'preview_mismatch', 'publisher_unverified', 'reconciliation_required', 'release_review_sync', 'schedule_expired', 'submission_attention', 'runner_busy']);
  const blockerCodes = Array.isArray(raw.blocker_codes)
    ? [...new Set(raw.blocker_codes.slice(0, 32).map(x => typeof x === 'string' && allowedCodes.has(x) ? x : 'unknown'))]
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

export function nativeLessonJobCounts(): SanitizedRuntimeHealth['nativeLessonJobs'] {
  const byState: Record<string, number> = {};
  let total = 0;
  let leaseExpired = 0;
  try {
    const rows = handle().prepare(`SELECT state, COUNT(*) AS n,
      COUNT(CASE WHEN state='failed' AND error_code='native_lease_expired' THEN 1 END) AS lease_expired
      FROM native_lesson_jobs GROUP BY state LIMIT 7`).all() as Array<{ state: string; n: number; lease_expired: number }>;
    for (const row of rows) {
      if (!['queued', 'preparing', 'needs-preparation', 'review', 'failed', 'cancelled'].includes(row.state) || !Number.isSafeInteger(row.n) || row.n < 0) throw new Error();
      byState[row.state] = row.n;
      total += Number(row.n) || 0;
      leaseExpired += row.lease_expired;
    }
  } catch {
    return { available: false, byState: null, total: null, leaseExpired: null };
  }
  return { available: true, byState, total, leaseExpired };
}

export function questionnaireCounts(now:Date,db=handle()):SanitizedRuntimeHealth['questionnaires']{
  const since=new Date(now.getTime()-86_400_000).toISOString();
  const stalledBefore=new Date(now.getTime()-5*60_000).toISOString();
  try{
    const row=db.prepare(`SELECT
      COUNT(CASE WHEN json_extract(result_json,'$.source')='skipped' THEN 1 END) AS skipped,
      COUNT(CASE WHEN json_extract(result_json,'$.source')='model' THEN 1 END) AS model,
      COUNT(CASE WHEN json_extract(result_json,'$.source')='fallback' THEN 1 END) AS fallback,
      COUNT(CASE WHEN json_extract(result_json,'$.source')='fallback'
       AND COALESCE(generation_failure,json_extract(result_json,'$.failure')) IN ('engine-missing','engine-auth','engine-quota','engine-timeout','engine-failed') THEN 1 END) AS engine_fallback,
      COUNT(CASE WHEN generation_finished_at IS NULL
       AND julianday(generation_started_at)<=julianday(?) THEN 1 END) AS stalled
      FROM booking_questionnaires WHERE julianday(created_at)>julianday(?) AND julianday(created_at)<=julianday(?)`)
      .get(stalledBefore,since,now.toISOString())!;
    return {skipped:Number(row.skipped),model:Number(row.model),fallback:Number(row.fallback),engineFallback:Number(row.engine_fallback),stalled:Number(row.stalled)};
  }catch{return null;}
}

function siteOrigin(): string | null {
  try {
    const value = process.env.SITE_URL ?? '';
    if (value.length > 2048) return null;
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin.length <= 255 ? url.origin : null;
  } catch { return null; }
}

export function sanitizedRuntimeHealth(now: Date = new Date()): SanitizedRuntimeHealth {
  return {
    at: now.toISOString(),
    buildSha: /^[a-f0-9]{40}$/.test(process.env.BUILD_SHA ?? '') ? process.env.BUILD_SHA! : null,
    image: /^ghcr\.io\/its-nix\/meabeclick@sha256:[a-f0-9]{64}$/.test(process.env.STAGING_IMAGE ?? '') ? process.env.STAGING_IMAGE! : null,
    siteUrl: siteOrigin(),
    workers: {
      nativeLesson: {
        enabled: process.env.NATIVE_LESSON_AUTHORING_ENABLED === 'true',
        intervalSeconds: 30,
        lastQueueRequestedAt: nativeLessonLastQueueRequestedAt,
      },
      learningFeedback: {
        enabled: process.env.LEARNING_FEEDBACK_ENABLED === 'true',
        intervalSeconds: 300,
        lastQueueRequestedAt: learningFeedbackLastQueueRequestedAt,
      },
    },
    marketingWorker: readMarketingWorkerHealth(now),
    nativeLessonJobs: nativeLessonJobCounts(),
    questionnaires: questionnaireCounts(now),
  };
}
