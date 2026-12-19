// Old links in inboxes, bookmarks and campaign posts land on the right new page, without old tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { legacyRedirect } from '../../../frontend/lib/legacy-redirects.ts';

test('/booking keeps its campaign query and goes to /book', () => {
  assert.deepEqual(legacyRedirect('/booking', '?utm_source=ig'), { location: '/book?utm_source=ig', status: 308 });
  assert.deepEqual(legacyRedirect('/booking/', ''), { location: '/book', status: 308 });
  assert.deepEqual(legacyRedirect('/booking/step-2', '?x=1'), { location: '/book', status: 307 });
});

test('an old sign-in link lands on sign-in without its token', () => {
  assert.deepEqual(legacyRedirect('/enter', '?t=abc'), { location: '/student', status: 307 });
  assert.equal(legacyRedirect('/confirm-booking', '?token=x').location, '/book');
  for (const path of ['/portal', '/onboarding', '/app/student', '/app/students-games', '/app/parent']) {
    assert.equal(legacyRedirect(path, '?token=x').location, '/student', path);
  }
});

test('old tutor pages go to the tutor dashboard', () => {
  for (const path of ['/app/dashboard', '/app/students/s1', '/login', '/app/report/5', '/app/tutor-setup', '/app/tutor-setup/abc',
    '/app/library', '/app/library/connection', '/app/plan/3', '/app/metrics', '/app/marketing', '/app/quiz-content/t/1',
    '/app/native-review-activities', '/app/receipt/9']) {
    assert.deepEqual(legacyRedirect(path, '?q=1'), { location: '/tutor', status: 307 }, path);
  }
});

test('any other old app page goes to sign-in', () => {
  assert.deepEqual(legacyRedirect('/app', ''), { location: '/signin', status: 307 });
  assert.deepEqual(legacyRedirect('/app/something-else', '?a=b'), { location: '/signin', status: 307 });
});

test('new pages are not redirected', () => {
  for (const path of ['/book', '/signin', '/student', '/tutor', '/', '/practice/x', '/apple', '/bookings', '/application']) {
    assert.equal(legacyRedirect(path, '?utm=1'), null, path);
  }
});

test('the proxy applies the redirects first', () => {
  const src = readFileSync('frontend/proxy.ts', 'utf8');
  assert.ok(src.includes('legacyRedirect('), 'proxy calls legacyRedirect');
  assert.ok(src.indexOf('legacyRedirect(') < src.indexOf('randomBytes('), 'redirects come before the page policy');
  assert.doesNotMatch(src, /from\s+['"][^'"]*src\//);
});

test('the proxy sees the old paths', () => {
  const src = readFileSync('frontend/proxy.ts', 'utf8');
  const matcher = new RegExp(`^${JSON.parse(src.match(/matcher:\s*\[(".*")\]/)[1])}$`);
  for (const path of ['/booking', '/confirm-booking', '/enter', '/portal', '/login', '/onboarding', '/app/dashboard', '/app/native-review-activities', '/app/tutor-setup/callback']) {
    assert.equal(matcher.test(path), true, path);
  }
});
