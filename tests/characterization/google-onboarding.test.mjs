import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login, familySession } from './harness.mjs';

export const googleTestServer = () => startServer({ fakeGoogle: true, env: {
  GOOGLE_LOGIN_CLIENT_ID: 'login-client.apps.googleusercontent.com', GOOGLE_LOGIN_CLIENT_SECRET: 'synthetic-secret',
  GOOGLE_TUTOR_EMAILS: 'tutor@gmail.com',
} });
const cookieOf = (r, prefix) => r.headers.getSetCookie().find(c => c.startsWith(prefix + '='))?.split(';')[0];
const usesNext = process.env.MEABECLICK_TEST_RUNTIME === 'next';
const signupPath = usesNext ? '/onboarding/submit' : '/onboarding';
export async function beginGoogle(server, fields = {}, cookie = '') {
  const response = await fetch(server.baseUrl + '/auth/google/start', { method: 'POST', redirect: 'manual',
    headers: { Origin: server.baseUrl, Cookie: cookie }, body: new URLSearchParams(fields) });
  assert.equal(response.status, 303);
  const provider = new URL(response.headers.get('location'));
  assert.equal(provider.origin, 'https://accounts.google.com');
  return { provider, cookie: [cookie, cookieOf(response, 'maab_google_flow')].filter(Boolean).join('; ') };
}
export async function finishGoogle(server, flow, profile = {}) {
  const code = 'login.' + Buffer.from(JSON.stringify({ nonce: flow.provider.searchParams.get('nonce'), ...profile })).toString('base64url');
  return fetch(server.baseUrl + '/auth/google/callback?' + new URLSearchParams({ state: flow.provider.searchParams.get('state'), code }),
    { redirect: 'manual', headers: { Cookie: flow.cookie } });
}
async function seed(server, email = 'parent@gmail.com') {
  const tutor = await login(server.baseUrl);
  const res = await fetch(server.baseUrl + '/api/students', { method: 'POST', headers: { Cookie: tutor, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'onboarding-child', name: 'נועה לדוגמה', email, phone: '0501234567', level: 'כיתה ח', subject: 'מתמטיקה' }) });
  assert.equal(res.status, 200);
  const get = async scope => (await (await fetch(server.baseUrl + '/api/students/onboarding-child/link', { method: 'POST',
    headers: { Cookie: tutor, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope }) })).json());
  const parent = await get('account');
  return { parentCookie: await familySession(parent.link), child: await get('student') };
}
const dbRead = (server, sql) => { const db = new DatabaseSync(server.dbPath); try { return db.prepare(sql).all(); } finally { db.close(); } };

test('WhatsApp invitation links Google to the existing child and keeps parent access separate', async () => {
  const s = await googleTestServer();
  try {
    const { child, parentCookie } = await seed(s);
    const token = child.link.split('#')[1];
    for (let n = 0; n < 2; n++) {
      const inspect = await fetch(s.baseUrl + '/api/access/inspect', { method: 'POST', headers: { Cookie: parentCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      assert.equal((await inspect.json()).previewDestination, '/app/student?s=onboarding-child');
      assert.equal(inspect.headers.getSetCookie().length, 0, 'preview preserves the parent session');
    }
    const flow = await beginGoogle(s, { token });
    const response = await finishGoogle(s, flow);
    assert.equal(response.headers.get('location'), '/app/student?s=onboarding-child');
    const childCookie = cookieOf(response, 'maab_family');
    assert.ok(childCookie);
    assert.equal((await fetch(s.baseUrl + '/api/portal/onboarding-child?kind=parent', { headers: { Cookie: childCookie } })).status, 401);
    assert.equal((await fetch(s.baseUrl + '/app/parent', { redirect: 'manual', headers: { Cookie: parentCookie } })).status, 200);
    assert.equal(dbRead(s, 'SELECT * FROM students_v2').length, 1, 'Google did not duplicate the learner');
    assert.equal(dbRead(s, 'SELECT * FROM accounts').length, 1);
    const again = await finishGoogle(s, await beginGoogle(s));
    assert.equal(again.headers.get('location'), '/app/student?s=onboarding-child', 'later independent sign-in opens the same child');
    const replay = await finishGoogle(s, flow);
    assert.match(replay.headers.get('location'), /authError=expired/);
  } finally { await s.stop(); }
});

test('a known Google mailbox opens the existing family; a third-party email requires existing access', async () => {
  for (const email of ['parent@gmail.com', 'parent@example.test']) {
    const s = await googleTestServer();
    try {
      await seed(s, email);
      const response = await finishGoogle(s, await beginGoogle(s), { email, subject: 'parent-subject' });
      assert.equal(response.headers.get('location'), email.endsWith('@gmail.com') ? '/app/parent' : '/portal?authError=email-proof');
      assert.equal(dbRead(s, 'SELECT * FROM accounts').length, 1);
    } finally { await s.stop(); }
  }
});

test('an independent student or parent can onboard without booking, phone, or a parent email', async () => {
  for (const role of ['learner', 'parent']) {
    const s = await googleTestServer();
    try {
      const callback = await finishGoogle(s, await beginGoogle(s, { next: '/booking?resume=1' }));
      assert.equal(callback.headers.get('location'), '/onboarding');
      const cookie = cookieOf(callback, 'maab_google_pending');
      const response = await fetch(s.baseUrl + signupPath, { method: 'POST', redirect: 'manual', headers: { Origin: s.baseUrl, Cookie: cookie, Accept: 'text/html' },
        body: new URLSearchParams({ role, name: 'נועה לדוגמה', level: 'כיתה ח' }) });
      assert.equal(response.status, 303);
      assert.equal(response.headers.get('location'), '/booking?resume=1');
      const account = dbRead(s, 'SELECT * FROM accounts')[0];
      assert.equal(account.is_self, role === 'learner' ? 1 : 0);
      assert.equal(account.phone, null);
      assert.equal(dbRead(s, 'SELECT * FROM bookings_v2').length, 0);
      const identity = dbRead(s, 'SELECT * FROM google_identities')[0];
      assert.equal(identity.scope_kind, 'account');
      const again = await finishGoogle(s, await beginGoogle(s));
      assert.match(again.headers.get('location'), role === 'learner' ? /^\/app\/student\?s=/ : /^\/app\/parent$/);
      const replay = await fetch(s.baseUrl + signupPath, { method: 'POST', redirect: 'manual', headers: { Origin: s.baseUrl, Cookie: cookie, Accept: 'text/html' }, body: new URLSearchParams({ role, name: 'Duplicate', level: 'כיתה ח' }) });
      assert.equal(replay.status, 303);
      assert.equal(dbRead(s, 'SELECT * FROM accounts').length, 1);
    } finally { await s.stop(); }
  }
});

test('a self-signed-up adult never reaches the parent dashboard; a parent still does', async () => {
  for (const role of ['learner', 'parent']) {
    const s = await googleTestServer();
    try {
      const callback = await finishGoogle(s, await beginGoogle(s, {}));
      const pending = cookieOf(callback, 'maab_google_pending');
      const done = await fetch(s.baseUrl + signupPath, { method: 'POST', redirect: 'manual', headers: { Origin: s.baseUrl, Cookie: pending, Accept: 'text/html' },
        body: new URLSearchParams({ role, name: 'נועה לדוגמה', level: 'כיתה ח' }) });
      const session = done.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !c.startsWith('maab_google_pending')).join('; ');
      const parent = await fetch(s.baseUrl + '/app/parent', { redirect: 'manual', headers: { Cookie: session } });
      if (role === 'learner') {
        assert.equal(parent.status, usesNext ? 307 : 303);
        assert.match(parent.headers.get('location'), /^\/app\/student\?s=/);
        const portal = await fetch(s.baseUrl + '/portal', { redirect: 'manual', headers: { Cookie: session } });
        assert.match(portal.headers.get('location'), /^\/app\/student\?s=/);
        const student = await fetch(s.baseUrl + portal.headers.get('location'), { headers: { Cookie: session } });
        assert.doesNotMatch(await student.text(), /חזרה ללוח ההורה|חזרה לדף ההורים/);
      } else {
        assert.equal(parent.status, 200);
      }
      const booking = await fetch(s.baseUrl + (usesNext ? '/api/frontend/booking' : '/booking'), { headers: { Cookie: session } });
      if (usesNext) assert.equal((await booking.json()).askSource, true, 'a first-time account with no saved source is asked once');
      else assert.match(await booking.text(), /askSource:true/, 'a first-time account with no saved source is asked once');
    } finally { await s.stop(); }
  }
});

test('the onboarding endpoint rejects invalid details, foreign forms and email conflicts', async t => {
  const server = await googleTestServer();
  t.after(server.stop);
  const email = 'registered-during-signup@gmail.com';
  const callback = await finishGoogle(server, await beginGoogle(server), { email });
  const pending = cookieOf(callback, 'maab_google_pending');
  assert.ok(pending);
  const submit = (form, origin = server.baseUrl, accept = 'application/json') =>
    fetch(server.baseUrl + '/onboarding/submit', {
      method: 'POST', redirect: 'manual',
      headers: { Origin: origin, Cookie: pending, Accept: accept }, body: new URLSearchParams(form),
    });
  const fields = { role: 'parent', name: 'נועה לדוגמה', level: 'כיתה ח' };
  const denied = await submit(fields, 'https://unrelated.test');
  assert.equal(denied.status, 403);
  const invalid = await submit({ role: 'parent' });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /כיתה/);
  const native = await submit({ role: 'parent' }, server.baseUrl, 'text/html');
  assert.equal(native.status, 303);
  assert.equal(native.headers.get('location'), '/onboarding?issue=details');
  assert.equal(dbRead(server, 'SELECT * FROM accounts').length, 0);
  await seed(server, email);
  const conflict = await submit(fields);
  assert.equal(conflict.status, 409);
  assert.equal(dbRead(server, 'SELECT * FROM accounts').length, 1);
  assert.equal(dbRead(server, 'SELECT * FROM google_identities').length, 0);
});

test('a conflicting Google identity cannot claim a child; the invitation remains available', async () => {
  const s = await googleTestServer();
  try {
    const { child } = await seed(s);
    await finishGoogle(s, await beginGoogle(s), { email: 'parent@gmail.com', subject: 'same-subject' });
    const response = await finishGoogle(s, await beginGoogle(s, { token: child.link.split('#')[1] }), { email: 'parent@gmail.com', subject: 'same-subject' });
    assert.match(response.headers.get('location'), /authError=conflict/);
    assert.equal(cookieOf(response, 'maab_family'), undefined);
    const valid = await finishGoogle(s, await beginGoogle(s, { token: child.link.split('#')[1] }), { subject: 'real-child' });
    assert.equal(valid.headers.get('location'), '/app/student?s=onboarding-child');
  } finally { await s.stop(); }
});

test('OAuth requires the initiating browser, correct nonce, issuer, audience, expiry, verification, and signature', async () => {
  const s = await googleTestServer();
  try {
    const first = await beginGoogle(s, { next: 'https://evil.test' });
    assert.equal(first.provider.searchParams.get('scope'), 'openid email profile');
    assert.equal(first.provider.searchParams.get('code_challenge_method'), 'S256');
    const stolen = await finishGoogle(s, { ...first, cookie: '' });
    assert.match(stolen.headers.get('location'), /authError=expired/);
    for (const profile of [{ nonce: 'wrong' }, { audience: 'wrong' }, { issuer: 'https://evil.test' }, { azp: 'another-client' }, { verified: false }, { expired: true }, { tampered: true }]) {
      const response = await finishGoogle(s, await beginGoogle(s), profile);
      assert.match(response.headers.get('location'), /authError=google/);
      assert.equal(cookieOf(response, 'maab_family'), undefined);
    }
    assert.equal(dbRead(s, 'SELECT * FROM google_identities').length, 0);
  } finally { await s.stop(); }
});

test('Google tutor sessions require an allowed email assigned to a teacher', async () => {
  const s = await googleTestServer();
  try {
    const denied = await finishGoogle(s, await beginGoogle(s, { intent: 'tutor' }), { email: 'outsider@gmail.com' });
    assert.equal(denied.headers.get('location'), '/login?authError=tutor');
    assert.equal(cookieOf(denied, 'maab_session'), undefined);
    const unknown = await finishGoogle(s, await beginGoogle(s, { intent: 'tutor' }), { email: 'tutor@gmail.com' });
    assert.equal(unknown.headers.get('location'), '/login?authError=tutor');
    assert.equal(cookieOf(unknown, 'maab_session'), undefined);

    const owner = await login(s.baseUrl);
    const edit = await fetch(s.baseUrl + '/api/teachers/2', {
      method: 'PATCH', headers: { Cookie: owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ' Tutor@gmail.com ' }),
    });
    assert.equal(edit.status, 200);
    assert.equal((await edit.json()).tutor.email, 'tutor@gmail.com');
    const allowed = await finishGoogle(s, await beginGoogle(s, { intent: 'tutor', next: '/app/library' }), { email: 'tutor@gmail.com' });
    assert.equal(allowed.headers.get('location'), '/app/library');
    assert.match(cookieOf(allowed, 'maab_session'), /^maab_session=2\.\d+\./);
    assert.equal(cookieOf(allowed, 'maab_family'), undefined);
    const headers = { Cookie: cookieOf(allowed, 'maab_session') };
    const roster = await fetch(s.baseUrl + '/api/students', { headers });
    assert.equal(roster.status, 200);
    assert.deepEqual((await roster.json()).students, []);
    assert.equal((await fetch(s.baseUrl + '/api/payments/all', { headers })).status, 403);
    const db = new DatabaseSync(s.dbPath);
    try { db.prepare('UPDATE teachers SET active = 0 WHERE id = 2').run(); } finally { db.close(); }
    assert.equal((await fetch(s.baseUrl + '/api/students', { headers })).status, 401);
    const inactive = await finishGoogle(s, await beginGoogle(s, { intent: 'tutor' }), { email: 'tutor@gmail.com' });
    assert.equal(inactive.headers.get('location'), '/login?authError=tutor');
    assert.equal(cookieOf(inactive, 'maab_session'), undefined);
  } finally { await s.stop(); }
});

test('an allowlisted owner signs in with Google and opens the protected dashboard', async () => {
  const s = await googleTestServer();
  try {
    const passwordSession = await login(s.baseUrl);
    const [owner] = dbRead(s, "SELECT id FROM teachers WHERE role='owner' AND active=1");
    const edit = await fetch(s.baseUrl + '/api/teachers/' + owner.id, {
      method: 'PATCH', headers: { Cookie: passwordSession, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tutor@gmail.com' }),
    });
    assert.equal(edit.status, 200);
    const flow = await beginGoogle(s, { intent: 'tutor', next: '/app/dashboard' });
    const result = await finishGoogle(s, flow, { email: 'tutor@gmail.com' });
    assert.equal(result.headers.get('location'), '/app/dashboard');
    const cookie = cookieOf(result, 'maab_session');
    assert.ok(cookie);
    const dashboard = await fetch(s.baseUrl + '/app/dashboard', { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(dashboard.status, 200);
  } finally { await s.stop(); }
});

test('existing device access can link Google, but logging out during linking invalidates the action', async () => {
  const s = await googleTestServer();
  try {
    const { parentCookie } = await seed(s, 'parent@example.test');
    const flow = await beginGoogle(s, { intent: 'link' }, parentCookie);
    const loggedOut = { ...flow, cookie: flow.cookie.split('; ').filter(c => c.startsWith('maab_google_flow=')).join('; ') };
    const denied = await finishGoogle(s, loggedOut, { email: 'parent@example.test' });
    assert.match(denied.headers.get('location'), /authError=expired/);
    const allowed = await finishGoogle(s, await beginGoogle(s, { intent: 'link' }, parentCookie), { email: 'parent@example.test' });
    assert.equal(allowed.headers.get('location'), '/app/parent');
  } finally { await s.stop(); }
});


test('an invitation revoked after Google starts cannot connect a profile', async () => {
  const s = await googleTestServer();
  try {
    const { child, parentCookie } = await seed(s);
    const flow = await beginGoogle(s, { token: child.link.split('#')[1] });
    await fetch(s.baseUrl + '/api/student-link', { method: 'POST', headers: { Cookie: parentCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'onboarding-child' }) });
    const result = await finishGoogle(s, flow);
    assert.match(result.headers.get('location'), /authError=expired/);
    assert.equal(dbRead(s, 'SELECT * FROM google_identities').length, 0);
  } finally { await s.stop(); }
});


test('choosing the unlinked parent Google account cannot accidentally bind it to the child', async () => {
  const s = await googleTestServer();
  try {
    const { child } = await seed(s);
    const wrong = await finishGoogle(s, await beginGoogle(s, { token: child.link.split('#')[1] }), { email: 'parent@gmail.com', subject: 'fresh-parent' });
    assert.match(wrong.headers.get('location'), /authError=parent-account/);
    assert.equal(dbRead(s, 'SELECT * FROM google_identities').length, 0);
    const right = await finishGoogle(s, await beginGoogle(s, { token: child.link.split('#')[1] }), { email: 'child@gmail.com', subject: 'correct-child' });
    assert.equal(right.headers.get('location'), '/app/student?s=onboarding-child');
  } finally { await s.stop(); }
});
