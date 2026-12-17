/**
 * POST /api/feedback — the public site-feedback form's write path.
 *
 * Only the order of checks lives here (a `+server.ts` cannot be imported
 * by `node --test`); the logic is in feedback-rate-limit.ts, site-feedback.ts
 * and site-feedback-store.ts:
 *   rate limit -> readJson -> honeypot -> validate -> store + file issue.
 *
 * A non-empty `website` is a bot filling a hidden field: answered exactly
 * like a success, nothing stored. Authenticated tutor sessions are not
 * special-cased. The log line never contains the message text.
 */
import { json } from '@sveltejs/kit';
import { readJson } from '$server/http.ts';
import { withinFeedbackRateLimit } from '$server/feedback-rate-limit.ts';
import { validateFeedback } from '$server/site-feedback.ts';
import { submitFeedback, githubConfigFromEnv } from '$server/site-feedback-store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
  try {
    if (!withinFeedbackRateLimit(getClientAddress())) {
      return json({ error: 'too many' }, { status: 429 });
    }

    const body = await readJson(request);
    if (body instanceof Response) return body;

    const website = (body as { website?: unknown } | null)?.website;
    if (typeof website === 'string' && website !== '') return json({ ok: true });

    const parsed = validateFeedback(body);
    if (!parsed.ok) return json({ error: 'bad message' }, { status: 400 });

    await submitFeedback({ message: parsed.message, page: parsed.page }, githubConfigFromEnv());
    return json({ ok: true });
  } catch (err) {
    console.error('/api/feedback', err instanceof Error ? err.name : 'error');
    return json({ error: 'server' }, { status: 500 });
  }
};
