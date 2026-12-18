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

// Any run of non-space, non-delimiter characters before the `@`, so a Hebrew
// local part (דוד.כהן@gmail.com) and an apostrophe (o'brien@x.com) are caught.
// The domain stays ASCII.
// A quoted local part ("דוד כהן"@x.com) may hold spaces, so it is its own branch.
const EMAIL = /(?:"[^"\r\n]{1,64}"|[^\s@<>()[\],;:"]+)@[\w-]+(?:\.[\w-]+)+/gu;
// A one-letter Hebrew clitic glued with a hyphen (ב-, ל-, ו-) is a word, not
// part of the address, so it stays when the address after it is removed.
const HEBREW_PREFIX = /^(\p{Script=Hebrew}-)?[\s\S]+$/u;
// What people put between phone digits: whitespace, ASCII and typographic
// dashes (U+2010-2015, U+2212), the Hebrew maqaf (U+05BE), dots, parentheses,
// and the invisible direction marks Hebrew keyboards and copy-paste add
// (U+200E/F, U+202A-E, U+2066-9), zero-width characters (U+200B-D, U+2060,
// U+FEFF) and the full-width hyphen (U+FF0D).
const SEPARATORS =
  '[\\s\\-.()\\u200B-\\u200F\\u202A-\\u202E\\u2060\\u2066-\\u2069\\u2010-\\u2015\\u2212\\u05BE\\uFF0D\\uFEFF]*';
// 7+ digits in any script (\p{Nd}: ASCII, Arabic-Indic, full-width ...),
// optional leading plus: 052-123 4567, 0521234567, +972 52 123 4567.
const PHONE = new RegExp(`\\+?\\p{Nd}(?:${SEPARATORS}\\p{Nd}){6,}`, 'gu');

// A dotted date (17.12.2026, 5.1.27) has enough digits to look like a phone
// number but is not one, so it is kept. Only two-part-then-year dates qualify.
const DOTTED_DATE = /^\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4})$/;

export function redactPii(text: string): string {
  return text
    .replace(EMAIL, (match) => match.replace(HEBREW_PREFIX, `$1${REDACTED}`))
    .replace(PHONE, (match) => (DOTTED_DATE.test(match) ? match : REDACTED));
}

const PAGE_MAX = 200;

/** One line, at most PAGE_MAX characters: the page comes from the client. */
function capPage(page: string): string {
  return Array.from(page.replace(/\s+/g, ' ').trim()).slice(0, PAGE_MAX).join('');
}

/** A code fence one backtick longer than any run inside `text` (min 3). */
function fenceFor(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longestRun + 1));
}

export function validateFeedback(
  raw: unknown,
): { ok: true; message: string; page: string | null } | { ok: false } {
  if (typeof raw !== 'object' || raw === null) return { ok: false };
  const { message, page } = raw as { message?: unknown; page?: unknown };
  if (typeof message !== 'string') return { ok: false };
  const trimmed = message.trim();
  // Count characters, not UTF-16 units: an emoji is one character to the visitor.
  const length = Array.from(trimmed).length;
  if (length === 0 || length > MESSAGE_MAX) return { ok: false };
  const cleanPage = typeof page === 'string' ? (sanitizePath(page) ?? null) : null;
  // Redact before cutting, so a phone number or address that straddles the
  // cut cannot leave a readable fragment in the stored page.
  return {
    ok: true,
    message: trimmed,
    page: cleanPage === null ? null : capPage(redactPii(cleanPage)),
  };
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

  const fence = fenceFor(redacted);
  const messageBlock = `${fence}\n${redacted}\n${fence}`;

  // The page is client-controlled, so like the message it only appears inside
  // a code fence, never as text GitHub would render as a link or mention.
  let body = messageBlock;
  if (page !== null) {
    const safePage = capPage(redactPii(page));
    const pageFence = fenceFor(safePage);
    body = `עמוד:\n${pageFence}\n${safePage}\n${pageFence}\n\n${messageBlock}`;
  }

  return { title, body, labels: ['site-feedback'] };
}
