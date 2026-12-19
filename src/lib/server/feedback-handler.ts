/**
 * The logic of POST /api/feedback, kept out of the route file because a
 * SvelteKit `+server.ts` may only export HTTP method handlers and so cannot
 * be imported by `node --test`. The route (src/routes/api/feedback/+server.ts)
 * is a one-line call to `handleFeedbackPost`.
 *
 * Order of checks: read the body -> honeypot -> validate -> rate limit ->
 * store and file the issue. The cheap checks that need no state come first on
 * purpose: junk, bots and malformed requests never use up the per-IP or the
 * site-wide hourly budget, which is spent only by messages that would really
 * be stored. (Parsing is bounded by the request-body limit of the API runtime.)
 *
 * A non-empty `hp_field` is a bot filling a hidden field: answered exactly
 * like a success, nothing stored. (Not named `website`: browsers autofill
 * that, which would silently drop a real visitor's message.) The retry pass
 * over older unsent rows runs in the background; the visitor waits for the
 * new row only. Authenticated tutor sessions are not special-cased. The log
 * line never contains the message text.
 *
 * Every answer to a bad request is 400 `{error:'bad message'}`, malformed
 * JSON included; the page switches on the status code, never on the text.
 */
import { json } from './runtime-responses.ts';
import { readJson } from './http.ts';
import { withinFeedbackRateLimit } from './feedback-rate-limit.ts';
import { validateFeedback } from './site-feedback.ts';
import { submitFeedback, githubConfigFromEnv, type GithubConfig } from './site-feedback-store.ts';

export async function handleFeedbackPost(
  request: Request,
  getClientAddress: () => string,
  cfg: () => GithubConfig = githubConfigFromEnv,
): Promise<Response> {
  try {
    const body = await readJson(request);
    if (body instanceof Response) return json({ error: 'bad message' }, { status: 400 });

    const honeypot = (body as { hp_field?: unknown } | null)?.hp_field;
    if (typeof honeypot === 'string' && honeypot !== '') return json({ ok: true });

    const parsed = validateFeedback(body);
    if (!parsed.ok) return json({ error: 'bad message' }, { status: 400 });

    if (!withinFeedbackRateLimit(getClientAddress())) {
      return json({ error: 'too many' }, { status: 429 });
    }

    await submitFeedback({ message: parsed.message, page: parsed.page }, cfg());
    return json({ ok: true });
  } catch (err) {
    console.error('/api/feedback', err instanceof Error ? err.name : 'error');
    return json({ error: 'server' }, { status: 500 });
  }
}
