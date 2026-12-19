/**
 * Tutor dashboard login. Direct port of server/auth.mjs's `mountAuth`
 * POST /api/login handler.
 *
 * Cookie details are not in $server/auth.ts (see its checkPassword/makeToken
 * exports) — they live here, matching server/auth.mjs's inline `res.cookie`
 * call exactly: httpOnly, sameSite 'lax', secure only over https, 7 days,
 * path '/'. SvelteKit's `cookies.set` requires an explicit path.
 */
import { json } from '$server/runtime-responses.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { checkPassword, makeToken, COOKIE_NAME, COOKIE_MAX_AGE_SEC } from '$server/auth.ts';
import { allowLoginAttempt, forgiveLoginAttempt, LOGIN_WINDOW_MS } from '$server/login-rate-limit.ts';
import { ownerTeacher } from '$server/entities.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

// A wrong guess costs this long, so a client that stays under the attempt
// limit still cannot guess quickly.
const FAILURE_DELAY_MS = 750;

export const POST: RequestHandler = async ({ request, cookies, url, getClientAddress }) => {
  const client = getClientAddress();
  const attemptedAt = Date.now();
  if (!allowLoginAttempt(client, attemptedAt)) {
    return json({ error: 'ניסיתם להיכנס יותר מדי פעמים. נסו שוב בעוד רבע שעה.' }, {
      status: 429,
      headers: { 'Retry-After': String(LOGIN_WINDOW_MS / 1000), 'Cache-Control': 'no-store' },
    });
  }
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const given = String((body as Record<string, unknown>)?.password ?? '');

  if (!checkPassword(given)) {
    await delay(FAILURE_DELAY_MS);
    return json({ error: 'סיסמה שגויה' }, { status: 401 });
  }
  forgiveLoginAttempt(client, attemptedAt);

  const owner = ownerTeacher();
  if (!owner) return json({ error: 'אין חשבון בעלים פעיל' }, { status: 403 });

  // `secure` follows event.url's protocol, which SvelteKit derives from the
  // request URL — NOT from a header adapter-node parses for you. Express's
  // req.secure honors x-forwarded-proto because server/app.mjs sets
  // `app.set('trust proxy', 1)`. The equivalent under adapter-node is the
  // PROTOCOL_HEADER env var — it must be set to `x-forwarded-proto` for this
  // to see the real scheme behind Caddy. Left unset, adapter-node's
  // get_origin() does NOT fall back to inspecting headers; it hardcodes
  // 'https' unconditionally, so this line currently reads as "secure" only
  // because that hardcoded default happens to be correct while Caddy stays
  // HTTPS-only — not because the dependency here is actually wired up.
  // Enforcing PROTOCOL_HEADER is carried into the boot-check and compose
  // tasks; don't assume this is self-verifying without them.
  cookies.set(COOKIE_NAME, makeToken(owner.id), {
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    maxAge: COOKIE_MAX_AGE_SEC,
    path: '/',
  });
  return json({ ok: true });
};
