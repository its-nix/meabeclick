// tests/unit/shared/brand-tokens.test.mjs
//
// The logo and the favicon stay on the brand's primary blue, and the browser-facing logo URLs carry one
// cache-busting version. (The deck palette checks left with the lesson decks.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_LOGO_SRC } from '../../../frontend/lib/shared/brand.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const logoSvg = readFileSync(join(ROOT, 'static/images/logos/logo-slate.svg'), 'utf8');
const faviconSvg = readFileSync(join(ROOT, 'static/images/favicon.svg'), 'utf8');
const brandMark = readFileSync(join(ROOT, 'frontend/app/_public/chrome.tsx'), 'utf8');
const rootLayout = readFileSync(join(ROOT, 'frontend/app/layout.tsx'), 'utf8');

test('logo and favicon use the primary blue rather than the retired green', () => {
  const primary = '#2563eb';
  assert.match(logoSvg.toLowerCase(), new RegExp(primary, 'g'));
  assert.match(faviconSvg.toLowerCase(), new RegExp(primary, 'g'));
  assert.doesNotMatch(logoSvg.toLowerCase(), /#3f6212|#4d7c0f|#365314/);
  assert.doesNotMatch(faviconSvg.toLowerCase(), /#3f6212|#4d7c0f|#365314/);
});

test('browser-facing logo URLs carry the same cache-busting theme version', () => {
  const logoVersion = /logo-slate\.svg\?v=([a-z0-9-]+)/.exec(BRAND_LOGO_SRC)?.[1];
  const faviconVersion = /favicon\.svg\?v=([a-z0-9-]+)/.exec(rootLayout)?.[1];
  assert.ok(logoVersion, 'the shared logo must bust cached pre-restoration assets');
  assert.match(brandMark, /src=\{BRAND_LOGO_SRC\}/);
  assert.equal(faviconVersion, logoVersion, 'logo and favicon cache versions must stay aligned');
});
