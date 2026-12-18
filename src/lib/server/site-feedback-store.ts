/**
 * Site feedback: save the visitor's message, then file it as a GitHub issue.
 *
 * The row is written before GitHub is contacted, so any failure (no token,
 * network, 4xx/5xx) leaves the message stored with `sent_at` NULL. Later
 * submissions retry such rows. Failures are logged as a status number only:
 * never the message text and never the token.
 */
import { handle } from './db.ts';
import { buildIssue } from './site-feedback.ts';
import { singleton } from './singleton.ts';

export type GithubConfig = { token?: string; repo: string; fetchImpl?: typeof fetch };

const DEFAULT_REPO = 'its-nix/meabeclick';
const MAX_ATTEMPTS = 5;
const RETRIES_PER_SUBMIT = 3;
const TIMEOUT_MS = 10_000;

export function githubConfigFromEnv(): GithubConfig {
  return {
    token: process.env.GITHUB_FEEDBACK_TOKEN?.trim() || undefined,
    repo: process.env.GITHUB_FEEDBACK_REPO || DEFAULT_REPO,
  };
}

// Rows being filed right now. A row stays `sent_at IS NULL` for the whole
// in-flight request, so without this a second submission would file it again.
// singleton() keeps it across Vite HMR re-evaluation in dev.
const inFlight = singleton('site-feedback-in-flight', () => new Set<number>());
// Rows GitHub accepted but whose success could not be written to SQLite. They
// stay `sent_at IS NULL` in the table, so this process must never post them
// again (a restart forgets them: the one case that can still file twice).
const postedUnrecorded = singleton(
  'site-feedback-posted-unrecorded',
  () => new Map<number, { issueUrl: string | null; at: string }>(),
);

const recordSent = (id: number, issueUrl: string | null, at: string) =>
  handle()
    .prepare(`UPDATE site_feedback SET sent_at = ?, issue_url = ? WHERE id = ? AND sent_at IS NULL`)
    .run(at, issueUrl, id);

type Row = { id: number; message: string; page: string | null };

/** Files one stored row. Returns true when GitHub accepted it. Never throws. */
async function fileRow(row: Row, cfg: GithubConfig, now: Date): Promise<boolean> {
  if (!cfg.token?.trim() || inFlight.has(row.id) || postedUnrecorded.has(row.id)) return false;
  const db = handle();
  // Only a still-unsent row under the attempt limit counts as an attempt. The
  // limit is checked here, not only when rows are selected: two overlapping
  // passes can pick the same row, and the slower one must not push it past it.
  try {
    const claimed = db
      .prepare(
        `UPDATE site_feedback SET attempts = attempts + 1
         WHERE id = ? AND sent_at IS NULL AND attempts < ?`,
      )
      .run(row.id, MAX_ATTEMPTS);
    if (Number(claimed.changes) === 0) return false;
  } catch {
    console.error('site feedback', 'claim');
    return false;
  }
  inFlight.add(row.id);
  try {
    const res = await (cfg.fetchImpl ?? fetch)(`https://api.github.com/repos/${cfg.repo}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildIssue(row.message, row.page)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error('site feedback', res.status);
      return false;
    }
    // GitHub accepted the issue, so the row counts as sent even if the reply
    // body is unreadable: leaving it unsent would file the same issue again.
    let issueUrl: string | null = null;
    try {
      const json = (await res.json()) as { html_url?: unknown };
      if (typeof json.html_url === 'string') issueUrl = json.html_url;
    } catch {
      // keep issueUrl null
    }
    // GitHub has the issue from here on. If SQLite cannot record that (twice
    // tried), remember it in memory so the row is never posted a second time.
    const at = now.toISOString();
    try {
      recordSent(row.id, issueUrl, at);
    } catch {
      try {
        recordSent(row.id, issueUrl, at);
      } catch {
        postedUnrecorded.set(row.id, { issueUrl, at });
        console.error('site feedback', 'record');
      }
    }
    return true;
  } catch {
    console.error('site feedback', 0);
    return false;
  } finally {
    inFlight.delete(row.id);
  }
}

/**
 * Files up to RETRIES_PER_SUBMIT older unsent rows, one after another. Never
 * throws (fileRow catches everything and the query is guarded), so it is safe
 * to start without awaiting: no unhandled rejection can come out of it.
 */
async function retryPending(currentId: number, cfg: GithubConfig, now: Date): Promise<void> {
  try {
    // Rows GitHub already accepted but SQLite could not record: write them down
    // now that the database may be back, so they stop blocking retry slots.
    for (const [id, done] of postedUnrecorded) {
      try {
        recordSent(id, done.issueUrl, done.at);
        postedUnrecorded.delete(id);
      } catch {
        // still failing: leave it for the next pass
      }
    }
    if (!cfg.token?.trim()) return;
    // Only rows older than the current one, and never one this process knows
    // GitHub already has, so those cannot take up the limited retry slots.
    const skipped = [...postedUnrecorded.keys()];
    const pending = handle()
      .prepare(
        `SELECT id, message, page FROM site_feedback
         WHERE sent_at IS NULL AND attempts < ? AND id < ?
           ${skipped.length ? `AND id NOT IN (${skipped.map(() => '?').join(',')})` : ''}
         ORDER BY id LIMIT ?`,
      )
      .all(MAX_ATTEMPTS, currentId, ...skipped, RETRIES_PER_SUBMIT) as Row[];
    for (const row of pending) await fileRow(row, cfg, now);
  } catch {
    console.error('site feedback', 'retry');
  }
}

/**
 * Stores the message and files it. The visitor waits for the new row only:
 * the retry pass over older rows runs in the background so that up to three
 * slow GitHub calls (10 s each) never hold up the response. `retried` settles
 * when that pass ends; the route ignores it, tests await it.
 */
export async function submitFeedback(
  input: { message: string; page: string | null },
  cfg: GithubConfig,
  now: Date = new Date(),
): Promise<{ id: number; sent: boolean; retried: Promise<void> }> {
  const db = handle();
  const inserted = db
    .prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, ?, ?)`)
    .run(input.message, input.page, now.toISOString());
  const id = Number(inserted.lastInsertRowid);

  const sent = await fileRow({ id, message: input.message, page: input.page }, cfg, now);
  const retried = retryPending(id, cfg, now);

  return { id, sent, retried };
}
