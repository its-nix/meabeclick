import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSafeBackendPath } from '../../frontend/lib/backend-path.ts';
import { safeHttpsUrl } from '../../frontend/lib/safe-url.ts';

test('backend paths allow ordinary API paths with query strings', () => {
  for (const path of ['/api/portal/AB12cd', '/api/portal/AB12cd?kind=parent', '/api/frontend/booking', '/api/bookings']) {
    assert.equal(isSafeBackendPath(path), true, path);
  }
});

test('backend paths refuse dot segments, encoded separators and non-local paths', () => {
  for (const path of [
    '/api/portal/..', '/api/portal/../students', '/api/portal/.', '/api/portal/%2e%2e', '/api/portal/%2E%2e/x',
    '/api/portal/.%2e', '/api/portal/a%2fb', '/api/portal/a%5Cb', '/api/portal/a\\b',
    '//evil.example/x', 'api/portal/x', 'https://evil.example/', '/api/portal/a b', '/api/portal/a\u0000b',
  ]) {
    assert.equal(isSafeBackendPath(path), false, path);
  }
});

test('dots inside a segment are fine', () => {
  assert.equal(isSafeBackendPath('/api/files/report.v2.pdf'), true);
  assert.equal(isSafeBackendPath('/api/x?next=/../y'), true);
});

test('safeHttpsUrl follows https links only', () => {
  assert.equal(safeHttpsUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://example.com', '//evil.example', 'not a url', '', null, undefined]) {
    assert.equal(safeHttpsUrl(bad), undefined, String(bad));
  }
});
