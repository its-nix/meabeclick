import { createRemoteJWKSet } from 'jose';
import { database } from '../db.ts';
import { gmailMailer } from '../mail.ts';
import { exchangeGoogleCode, googleConfig } from './google.ts';
import { createAuthHandlers, type AuthHandlers } from './handlers.ts';

let handlers: AuthHandlers | null = null;

/** The sign-in handlers wired to the real database, Gmail, Google and clock. Built on first use. */
export function authHandlers(): AuthHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  handlers = createAuthHandlers({
    db: database(),
    mailer: gmailMailer(),
    google: googleConfig(),
    googleKeys: createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 10_000 }),
    exchangeCode: (config, code, verifier) => exchangeGoogleCode(config, code, verifier),
    now: () => new Date(),
    siteUrl,
  });
  return handlers;
}
