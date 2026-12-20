// Source checks for the sign-in routes and pages: nothing here loads Next.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const APP = new URL('../../../frontend/app/', import.meta.url).pathname;
const read = rel => readFileSync(join(APP, rel), 'utf8');

function routesUnder(rel) {
  const out = [];
  for (const name of readdirSync(join(APP, rel))) {
    const path = join(rel, name);
    if (statSync(join(APP, path)).isDirectory()) out.push(...routesUnder(path));
    else if (name === 'route.ts') out.push(path);
  }
  return out;
}

test('the link page never redeems the link', () => {
  assert.doesNotMatch(read('signin/link/page.tsx'), /redeemLink|database\(|authHandlers/);
});

test('the confirm routes accept only POST', () => {
  for (const rel of ['signin/email', 'signin/link/confirm', 'signin/pick/confirm', 'signout']) {
    const src = read(`${rel}/route.ts`);
    assert.match(src, /export const POST/, rel);
    assert.doesNotMatch(src, /export (const|async function) GET/, rel);
  }
});

test('every route only delegates to the handlers', () => {
  const routes = [...routesUnder('signin'), 'signout/route.ts'];
  assert.equal(routes.length, 6);
  for (const rel of routes) {
    const src = read(rel);
    assert.match(src, /authHandlers\(\)\.\w+\(req\)/, rel);
    assert.ok(src.trimEnd().split('\n').length <= 6, rel);
  }
});

test('the pages show only known error codes', () => {
  assert.match(read('signin/page.tsx'), /SIGN_IN_ERRORS/);
  assert.match(read('signin/page.tsx'), /Object\.hasOwn\(SIGN_IN_ERRORS/);
});
