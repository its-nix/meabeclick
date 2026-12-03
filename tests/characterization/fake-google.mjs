// tests/characterization/fake-google.mjs
//
// A fake Google for the test server only: harness.mjs loads it with
// `node --import` when a test asks for `fakeGoogle`. It answers the service
// account's sign-in and the calendar's event writes, records every request
// it answers (one JSON line each, in $FAKE_GOOGLE_LOG), and lets every
// other request through to the real fetch. Production code has no hook for
// it: the app makes its ordinary calls to Google, and this stands in front.
import { appendFileSync, existsSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { SignJWT, exportJWK } from 'jose';
import {fakeLearningGoogle} from './fake-learning-google.mjs';
const loginKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const loginJwk = { ...await exportJWK(loginKey.publicKey), kid: 'login-test', alg: 'RS256', use: 'sig' };

const realFetch = globalThis.fetch;
const GOOGLE = new Set(['oauth2.googleapis.com', 'www.googleapis.com','sheets.googleapis.com','docs.googleapis.com']);
let events = 0;
const calendarEvents = new Set();
let patchFailures = Number(process.env.FAKE_BOOKING_PATCH_FAILURES ?? 0);
let deleteFailures = Number(process.env.FAKE_BOOKING_DELETE_FAILURES ?? 0);
const deletedEvents = new Set();
let forgetEvent = !!process.env.FAKE_BOOKING_EVENT_DISAPPEARED;
let failReplacement = !!process.env.FAKE_BOOKING_FAIL_BEFORE_INSERT;
let loseReplacementResponse = !!process.env.FAKE_BOOKING_LOSE_REPLACEMENT_RESPONSE;

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!GOOGLE.has(url.hostname)) return realFetch(input, init);

  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  appendFileSync(process.env.FAKE_GOOGLE_LOG, JSON.stringify({
    method: init.method ?? 'GET', url: url.href, headers, body: init.body == null ? null : String(init.body),
  }) + '\n');

  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const learning=await fakeLearningGoogle(url,init);
  if(learning)return learning instanceof Response?learning:answer(200,learning);
  if (url.pathname === '/oauth2/v3/certs') return answer(200, { keys: [loginJwk] });
  if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
    const form = new URLSearchParams(String(init.body ?? ''));
    const code = form.get('code') ?? '';
    if (code.startsWith('login.')) {
      const profile = JSON.parse(Buffer.from(code.slice(6), 'base64url').toString());
      const claims = { sub: profile.subject ?? 'google-student', email: profile.email ?? 'student@gmail.com',
        email_verified: profile.verified ?? true, name: profile.name ?? 'נועה לדוגמה', nonce: profile.nonce, hd: profile.hd, azp: profile.azp };
      let token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'login-test' })
        .setIssuer(profile.issuer ?? 'https://accounts.google.com').setAudience(profile.audience ?? form.get('client_id'))
        .setIssuedAt().setExpirationTime(profile.expired ? '0s' : '5m').sign(loginKey.privateKey);
      if (profile.tampered) token = token.slice(0, -8) + 'tampered';
      return answer(200, { id_token: token, access_token: 'fake-login-access-token', token_type: 'Bearer' });
    }
    return answer(200, { access_token: 'fake-token', expires_in: 3600, token_type: 'Bearer' });
  }
  if (init.method === 'POST' && /^\/calendar\/v3\/calendars\/[^/]+\/events$/.test(url.pathname)) {
    const barrier = process.env.FAKE_BOOKING_CALENDAR_BARRIER;
    while (barrier && existsSync(barrier)) await setTimeout(10);
    const requested = JSON.parse(init.body).id;
    const id = requested ?? `fake-event-${++events}`;
    const path = url.pathname + '/' + id;
    if (calendarEvents.has(path)) return answer(409, { error: 'duplicate' });
    if (requested && failReplacement) {
      failReplacement = false;
      return answer(503, { error: 'insert failed' });
    }
    calendarEvents.add(path);
    if (requested && loseReplacementResponse) {
      loseReplacementResponse = false;
      throw new Error('connection reset after insert');
    }
    if (process.env.FAKE_BOOKING_CALENDAR_DELAY_MS) {
      await setTimeout(Number(process.env.FAKE_BOOKING_CALENDAR_DELAY_MS));
    }
    return answer(200, { id });
  }
  if (/^\/calendar\/v3\/calendars\/[^/]+\/events\/[^/]+$/.test(url.pathname)) {
    if (init.method === 'DELETE') {
      if (deleteFailures > 0) {
        deleteFailures--;
        return answer(503, { error: 'backendError' });
      }
      if (forgetEvent) {
        forgetEvent = false;
        calendarEvents.delete(url.pathname);
      }
      if (!calendarEvents.delete(url.pathname)) return answer(deletedEvents.has(url.pathname) ? 410 : 404, {});
      deletedEvents.add(url.pathname);
      return new Response(null, { status: 204 });
    }
    if (!calendarEvents.has(url.pathname)) return answer(404, { error: 'notFound' });
    if (init.method === 'PATCH' && patchFailures > 0) {
      patchFailures--;
      return answer(503, { error: 'backendError' });
    }
    if (init.method === 'PATCH') return answer(200, { id: url.pathname.split('/').at(-1) });
  }
  if ((!init.method || init.method === 'GET') && url.pathname.endsWith('/events') && url.searchParams.get('fields') === 'accessRole') {
    return answer(200, { accessRole: process.env.FAKE_BOOKING_ACCESS_ROLE ?? 'writer' });
  }
  return answer(404, { error: 'not faked' });
};
