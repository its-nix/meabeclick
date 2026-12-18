/**
 * Source-level checks that the booking flow, login and portal pages read
 * tutor names from `src/lib/tutors.ts` instead of hardcoding them — see
 * PRODUCT.md's "ready for a third tutor" pillar. A grep rather than a render:
 * these are Next.js components a plain node:test cannot mount, but "does this file's
 * source still contain the literal name" is exactly what a hardcode looks
 * like, and exactly what a real third tutor would break.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('the two server fallbacks no longer name ניקול', () => {
  const enroll = read('src/lib/server/enroll.ts');
  const studentsApi = read('src/routes/api/students/+server.ts');
  assert.doesNotMatch(enroll, /'ניקול'/, 'enroll.ts fallback must not name a specific tutor');
  assert.doesNotMatch(studentsApi, /'ניקול'/, 'students/+server.ts fallback must not name a specific tutor');
});

test('the booking flow reads every tutor mention from the roster', () => {
  const dir = join(ROOT, 'frontend/app/booking');
  const src = readdirSync(dir).filter(name => name.endsWith('.tsx')).map(name => readFileSync(join(dir, name), 'utf8')).join('\n');
  assert.doesNotMatch(src, /ניקול/, 'no hardcoded ניקול left in the booking flow');
  assert.doesNotMatch(src, /ליאור/, 'no hardcoded ליאור left in the booking flow');
  // Grammar check: contactTutor() is called, not a bare string interpolation
  // of a name captured once at the top (which would go stale if a family's
  // booking is later reassigned to a different default tutor).
  assert.match(src, /contactTutor\(\)\.name/, 'uses contactTutor().name, not a copied-out string');
});

test('the login subtitle reads from tutorNames()', () => {
  const src = read('frontend/app/(auth)/login/page.tsx');
  assert.match(src, /\{tutorNames\(\)\}/, 'renders the subtitle from tutorNames()');
  assert.doesNotMatch(src, /ניקול וליאור/, 'no hardcoded "ניקול וליאור" left in the login subtitle');
});

test('the portal\'s "כתבו ל..." link names the contact tutor', () => {
  const src = read('frontend/app/(auth)/portal/page.tsx');
  assert.match(src, /כתבו ל\{contactTutor\(\)\.name\}/, 'ל + contactTutor().name, built as ל + name');
  assert.doesNotMatch(src, /כתבו לניקול/, 'no hardcoded "כתבו לניקול" left in the portal page');
});

/**
 * A repo-wide net, on top of the per-file checks above: every .ts file
 * under src/ must be free of the literal tutor names, except the files the
 * approved design explicitly excludes (the roster itself and historical
 * migration seed data). app/parent and app/student were exempt while
 * another session owned them; Todoist 6hcWrpq7X4Hp7Vfq brought them in.
 * Comments are stripped first: a doc comment recalling the OLD hardcoded
 * copy (as email.ts's and this file's do) is not itself a hardcode.
 */
const EXEMPT = new Set([
  'src/lib/tutors.ts',
  'src/lib/server/migrations/002_family_access.ts',
  'tests/unit/tutor-roster-wiring.test.mjs',
]);

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

test('no other owned source file hardcodes ניקול or ליאור', () => {
  const offenders = [];
  for (const full of walk(join(ROOT, 'src'))) {
    const rel = relative(ROOT, full).split('\\').join('/');
    if (EXEMPT.has(rel)) continue;
    const code = stripComments(readFileSync(full, 'utf8'));
    if (/ניקול|ליאור/.test(code)) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('the tutor\'s phone number is typed in exactly one place', () => {
  // It was duplicated into booking, portal, app/parent and app/student;
  // src/lib/contact.ts is where it lives now.
  const offenders = [];
  for (const full of walk(join(ROOT, 'src'))) {
    const rel = relative(ROOT, full).split('\\').join('/');
    // The roster's own home, and historical migration seed data.
    if (rel === 'src/lib/contact.ts' || rel === 'src/lib/server/migrations/002_family_access.ts') continue;
    const code = stripComments(readFileSync(full, 'utf8'));
    if (/972546969891|0546969891/.test(code)) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});
