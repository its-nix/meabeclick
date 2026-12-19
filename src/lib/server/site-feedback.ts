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
// The local part is bounded (an address cannot exceed 254 characters), so a long
// run of text without an `@` cannot make the scan quadratic. The domain accepts
// any letters and digits, so an internationalised domain (bücher.example) is
// caught too.
const EMAIL = /(?:"[^"\r\n]{1,64}"|[^\s@<>()[\],;:"]{1,254})@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu;
// A one-letter Hebrew clitic glued with a hyphen (ב-, ל-, ו-) is a word, not
// part of the address, so it stays when the address after it is removed.
const HEBREW_PREFIX = /^(\p{Script=Hebrew}-)?[\s\S]+$/u;
// What people put between phone digits: whitespace, ASCII and typographic
// dashes (U+2010-2015, U+2212), the Hebrew maqaf (U+05BE), dots, parentheses,
// and the invisible direction marks Hebrew keyboards and copy-paste add
// (U+200E/F, U+202A-E, U+2066-9), zero-width characters (U+200B-D, U+2060,
// U+FEFF) and the full-width hyphen, parentheses and full stop (U+FF0D,
// U+FF08, U+FF09, U+FF0E).
const SEPARATORS =
  '[\\s\\-.()\\u200B-\\u200F\\u202A-\\u202E\\u2060\\u2066-\\u2069\\u2010-\\u2015\\u2212\\u05BE\\uFF0D\\uFF08\\uFF09\\uFF0E\\uFEFF]*';
// 7+ digits in any script (\p{Nd}: ASCII, Arabic-Indic, full-width ...),
// optional leading plus: 052-123 4567, 0521234567, +972 52 123 4567.
const PHONE = new RegExp(`\\+?\\p{Nd}(?:${SEPARATORS}\\p{Nd}){6,}`, 'gu');

// A dotted date (17.12.2026, 5.1.27) has enough digits to look like a phone
// number but is not one. The date is its own alternative, tried first at every
// position, so "17.12.2026 10:30" keeps the date and the time instead of
// letting the phone pattern swallow the date plus the hour after it.
const DATE_OR_PHONE = new RegExp(
  `(?<![\\d.])(?:0?[1-9]|[12]\\d|3[01])\\.(?:0?[1-9]|1[0-2])\\.(?:(?:19|20)\\d{2}|\\d{2})(?!\\d|[.\\-\\u2010-\\u2015\\u2212\\u05BE]\\d)|${PHONE.source}`,
  'gu',
);
const DOTTED_DATE = /^\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4})$/;

// Links and tokens. A pasted family invitation (/enter#<secret>) or tutor setup
// link (/app/tutor-setup/<code>) is a live sign-in credential, and a code
// fence leaves it readable, so these are removed before anything else:
// any web address, any link of ours, anything with a long fragment, and any
// long base64url-looking run (the site's secrets are 43 characters of it).
const LINKS_AND_SECRETS = new RegExp(
  [
    '(?:https?:\\/\\/|www\\.)[^\\s<>"\')\\]]+',
    '\\S*\\/(?:enter|app\\/tutor-setup)(?:[\\/#?]\\S*)?',
    '\\S*#[\\w-]{12,}\\S*',
    '[A-Za-z0-9_-]{24,}',
  ].join('|'),
  'giu',
);

const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

export function redactPii(text: string): string {
  // Match on the compatibility-normalised text, so full-width and other
  // look-alike characters (parent@example．com, ｐａｒｅｎｔ＠…) cannot hide a
  // contact detail; the public copy is the normalised one.
  return text
    .normalize('NFKC')
    // Invisible direction and zero-width marks can sit inside an address
    // (parent@example<RLM>.com) without being seen: drop them before matching.
    .replace(INVISIBLE, '')
    .replace(LINKS_AND_SECRETS, REDACTED)
    .replace(EMAIL, (match) => match.replace(HEBREW_PREFIX, `$1${REDACTED}`))
    .replace(DATE_OR_PHONE, (match) => (DOTTED_DATE.test(match) ? match : REDACTED));
}

const PAGE_MAX = 200;
const PAGE_INPUT_MAX = 1000;

// The only words of a page path that are published. The page is typed by the
// visitor (or prefilled from ?from=), and some site paths end in a secret (a
// tutor setup link carries a bearer code), so a path is cut at its first
// segment that is not one of these fixed route names: the code, an id or any
// free text after it never reaches the database or the public issue.
const PUBLIC_SEGMENTS = new Set([
  'booking', 'questions', 'confirm-booking', 'privacy', 'terms', 'login', 'portal', 'enter',
  'onboarding', 'sample-game', 'feedback', 'app', 'parent', 'student', 'students', 'games',
  'dashboard', 'quiz-content', 'library', 'connection', 'metrics', 'marketing', 'tutor-setup',
  'plan', 'report', 'receipt', 'done', 'callback',
]);

/**
 * The public part of a site path, or null when nothing of it is publishable.
 * The one place a page is normalised: it cuts at the first segment that is not
 * a route name and, past PAGE_MAX characters, at a segment boundary (never in
 * the middle of a word). Applying it to its own output changes nothing, so the
 * stored value and the published value are always the same.
 */
export function publicPagePath(path: string): string | null {
  const segments = path.slice(0, PAGE_INPUT_MAX).split('/').filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (const segment of segments) {
    if (!PUBLIC_SEGMENTS.has(segment) || length + segment.length + 1 > PAGE_MAX) break;
    kept.push(segment);
    length += segment.length + 1;
  }
  if (segments.length > 0 && kept.length === 0) return null;
  return `/${kept.join('/')}`;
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
  // A message cannot be longer than MESSAGE_MAX characters, i.e. at most twice
  // that many UTF-16 units: refuse anything bigger before doing any work on it.
  if (message.length > MESSAGE_MAX * 2 + 1000) return { ok: false };
  const trimmed = message.trim();
  // Count characters, not UTF-16 units: an emoji is one character to the visitor.
  const length = Array.from(trimmed).length;
  if (length === 0 || length > MESSAGE_MAX) return { ok: false };
  const sitePath = typeof page === 'string' ? sanitizePath(page.slice(0, PAGE_INPUT_MAX)) : undefined;
  const cleanPage = sitePath === undefined ? null : publicPagePath(sitePath);
  return {
    ok: true,
    message: trimmed,
    page: cleanPage,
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
  // Rows saved by earlier code may hold a longer path: publish the public part only.
  const publicPage = page === null ? null : publicPagePath(page);
  if (publicPage !== null) {
    const pageFence = fenceFor(publicPage);
    body = `עמוד:\n${pageFence}\n${publicPage}\n${pageFence}\n\n${messageBlock}`;
  }

  return { title, body, labels: ['site-feedback'] };
}
