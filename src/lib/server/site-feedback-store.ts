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
    token: process.env.GITHUB_FEEDBACK_TOKEN || undefined,
    repo: process.env.GITHUB_FEEDBACK_REPO || DEFAULT_REPO,
  };
}

// Rows being filed right now. A row stays `sent_at IS NULL` for the whole
// in-flight request, so without this a second submission would file it again.
// singleton() keeps it across Vite HMR re-evaluation in dev.
const inFlight = singleton('site-feedback-in-flight', () => new Set<number>());

type Row = { id: number; message: string; page: string | null };

/** Files one stored row. Returns true when GitHub accepted it. Never throws. */
async function fileRow(row: Row, cfg: GithubConfig, now: Date): Promise<boolean> {
  if (!cfg.token || inFlight.has(row.id)) return false;
  const db = handle();
  // Only a still-unsent row counts as an attempt; if it was sent meanwhile, skip.
  const claimed = db
    .prepare(`UPDATE site_feedback SET attempts = attempts + 1 WHERE id = ? AND sent_at IS NULL`)
    .run(row.id);
  if (Number(claimed.changes) === 0) return false;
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
    const json = (await res.json()) as { html_url?: unknown };
    const issueUrl = typeof json.html_url === 'string' ? json.html_url : null;
    db.prepare(`UPDATE site_feedback SET sent_at = ?, issue_url = ? WHERE id = ?`).run(
      now.toISOString(),
      issueUrl,
      row.id,
    );
    return true;
  } catch {
    console.error('site feedback', 0);
    return false;
  } finally {
    inFlight.delete(row.id);
  }
}

export async function submitFeedback(
  input: { message: string; page: string | null },
  cfg: GithubConfig,
  now: Date = new Date(),
): Promise<{ id: number; sent: boolean }> {
  const db = handle();
  const inserted = db
    .prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, ?, ?)`)
    .run(input.message, input.page, now.toISOString());
  const id = Number(inserted.lastInsertRowid);

  const sent = await fileRow({ id, message: input.message, page: input.page }, cfg, now);

  if (cfg.token) {
    const pending = db
      .prepare(
        `SELECT id, message, page FROM site_feedback
         WHERE sent_at IS NULL AND attempts < ? AND id != ?
         ORDER BY id LIMIT ?`,
      )
      .all(MAX_ATTEMPTS, id, RETRIES_PER_SUBMIT) as Row[];
    for (const row of pending) await fileRow(row, cfg, now);
  }

  return { id, sent };
}
