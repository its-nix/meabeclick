/**
 * The pure side of the site feedback form: validate what a visitor sent,
 * strip contact details from it, and shape it into a GitHub issue.
 *
 * The repo is public, so an issue must never carry an email, a phone
 * number, a mention that pings someone, or a link to another issue. The
 * message goes into a code fence (which stops GitHub rendering `@name` and
 * `#123`), and the title, which GitHub does render, has `@` and `#` removed.
 * No database and no network here — the store and GitHub client are
 * separate modules.
 */
import { sanitizePath } from './marketing.ts';

export const MESSAGE_MAX = 2000;
export const REDACTED = '[הוסר]';

const TITLE_MAX = 80;
const FALLBACK_TITLE = 'משוב מהאתר';

// ASCII-only on purpose: `\w` does not match Hebrew, so a Hebrew word glued
// to an address ("ב-a@b.com") is not swallowed into the match.
const EMAIL = /\w[\w.+-]*@[\w-]+(?:\.[\w-]+)+/g;
// 7+ digits, with spaces, dashes, dots or parentheses between them and an
// optional leading plus: 052-123 4567, 0521234567, +972 52 123 4567.
const PHONE = /\+?\d(?:[\s\-.()]*\d){6,}/g;

export function redactPii(text: string): string {
  return text.replace(EMAIL, REDACTED).replace(PHONE, REDACTED);
}

export function validateFeedback(
  raw: unknown,
): { ok: true; message: string; page: string | null } | { ok: false } {
  if (typeof raw !== 'object' || raw === null) return { ok: false };
  const { message, page } = raw as { message?: unknown; page?: unknown };
  if (typeof message !== 'string') return { ok: false };
  const trimmed = message.trim();
  if (trimmed.length === 0 || trimmed.length > MESSAGE_MAX) return { ok: false };
  const cleanPage = typeof page === 'string' ? (sanitizePath(page) ?? null) : null;
  return { ok: true, message: trimmed, page: cleanPage };
}

export function buildIssue(
  message: string,
  page: string | null,
): { title: string; body: string; labels: string[] } {
  const redacted = redactPii(message);

  const firstLine = redacted.split('\n').find((line) => line.trim() !== '') ?? '';
  const title =
    Array.from(firstLine.replace(/[@#]/g, '').trim())
      .slice(0, TITLE_MAX)
      .join('')
      .trim() || FALLBACK_TITLE;

  const longestRun = Math.max(0, ...(redacted.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));

  // The page is outside the fence, so it gets the same treatment as the title.
  const pageLine = page === null ? '' : `עמוד: ${redactPii(page).replace(/[@#`]/g, '')}\n\n`;
  const body = `${pageLine}${fence}\n${redacted}\n${fence}`;

  return { title, body, labels: ['site-feedback'] };
}
