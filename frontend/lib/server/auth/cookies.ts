export const SESSION_COOKIE = 'mb_session', GOOGLE_FLOW_COOKIE = 'mb_google_flow';

/** One cookie's value from a Cookie header. */
export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

function build(name: string, value: string, opts: { path: string; maxAgeSec?: number; secure: boolean }): string {
  return [
    `${name}=${value}`,
    `Path=${opts.path}`,
    ...(opts.maxAgeSec === undefined ? [] : [`Max-Age=${opts.maxAgeSec}`]),
    'HttpOnly',
    'SameSite=Lax',
    ...(opts.secure ? ['Secure'] : []),
  ].join('; ');
}

/** The session cookie. Without persistent it has no Max-Age, so it ends with the browser session. */
export function sessionCookie(token: string, opts: { persistent: boolean; maxAgeSec: number; secure: boolean }): string {
  return build(SESSION_COOKIE, token, { path: '/', maxAgeSec: opts.persistent ? opts.maxAgeSec : undefined, secure: opts.secure });
}

/** The short-lived cookie that ties a Google sign-in to the browser that started it. */
export function googleFlowCookie(secret: string, opts: { maxAgeSec: number; secure: boolean }): string {
  return build(GOOGLE_FLOW_COOKIE, secret, { path: '/signin/google', maxAgeSec: opts.maxAgeSec, secure: opts.secure });
}

export function clearCookie(name: string, opts: { secure: boolean; path?: string }): string {
  return build(name, '', { path: opts.path ?? '/', maxAgeSec: 0, secure: opts.secure });
}
