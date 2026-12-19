/**
 * Runs due jobs inside the app process: every 30 seconds, and when kicked (right after a report is filed).
 * One pass at a time; a kick during a pass asks for one more pass after it. Kinds without a handler stay queued.
 */
import type { DatabaseSync } from 'node:sqlite';
import { claimJob, failJob, finishJob, safeErrorCode, type Job } from './queue.ts';

export type JobHandler = (job: Job, ctx: { db: DatabaseSync; now: () => Date }) => Promise<void>;
export interface RunnerDeps { db: DatabaseSync; handlers: Readonly<Record<string, JobHandler>>; now: () => Date; log: (line: string) => void }

/** Claims and runs due jobs one at a time, until none is due or limit jobs ran. */
export async function runDueJobs(deps: RunnerDeps, limit = 20): Promise<{ ran: number; failed: number }> {
  const kinds = Object.keys(deps.handlers);
  let ran = 0, failed = 0;
  while (ran < limit) {
    const job = claimJob(deps.db, kinds, deps.now());
    if (!job) break;
    ran++;
    try {
      await deps.handlers[job.kind](job, { db: deps.db, now: deps.now });
      finishJob(deps.db, job.id, job.attempts, deps.now());
    } catch (err) {
      const code = safeErrorCode(err);
      deps.log(`job ${job.id} ${job.kind} attempt ${job.attempts}: ${code}`);
      if (failJob(deps.db, job.id, job.attempts, code, deps.now()) === 'failed') failed++;
    }
  }
  return { ran, failed };
}

export function startJobRunner(deps: RunnerDeps & { intervalMs?: number }): { kick(): void; stop(): Promise<void> } {
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const pass = (): void => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = (async () => {
      do {
        again = false;
        try {
          await runDueJobs(deps);
        } catch (err) {
          deps.log(`jobs: pass failed: ${safeErrorCode(err)}`);
        }
      } while (again && !stopped);
    })().finally(() => { running = null; });
  };

  const timer = setInterval(() => { if (!running) pass(); }, deps.intervalMs ?? 30_000);
  timer.unref();

  return {
    kick: pass,
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (running) await running;
    },
  };
}
