import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('admin access actions offer a WhatsApp handoff and a shown link, and no join code', () => {
  const access = readFileSync('frontend/app/app/students/[code]/record-profile.tsx', 'utf8');

  assert.match(access, /שליחה בוואטסאפ/);
  assert.match(access, /הצגת הקישור/);
  assert.doesNotMatch(access, /קוד צירוף|joinCode/, 'join codes no longer exist');
  assert.match(access, /role="status"/);
});

test('the login page offers no link or code entry', () => {
  const portal = readFileSync('frontend/app/(auth)/portal/page.tsx', 'utf8');

  assert.doesNotMatch(portal, /request-link|api\/join/, 'no link or code entry on the login page');
});
