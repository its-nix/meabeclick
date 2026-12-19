// New code imports nothing from the old src/ tree, and the shared modules stand on their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const NEW_CODE = [
  'frontend/lib/server', 'frontend/lib/tree', 'frontend/lib/shared',
  'frontend/app/book', 'frontend/app/signin', 'frontend/app/signout', 'frontend/app/student', 'frontend/app/tutor',
  'frontend/app/cron', 'frontend/app/files', 'frontend/app/practice',
  'frontend/components', 'scripts/backend',
];
// Retired with the old pages that import it; Task 3 deletes it and this entry.
const RETIRED = new Set(['frontend/components/quiz-signals.tsx']);
const CODE = /\.(ts|tsx|mjs|js)$/;
const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)(['"])([^'"\n]+)\1/g;

function codeFiles(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true })
    .map((f) => join(dir, String(f)))
    .filter((f) => CODE.test(f) && !f.includes('node_modules') && statSync(join(ROOT, f)).isFile());
}

function specifiers(file) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  return [...text.matchAll(SPECIFIER)].map((m) => m[2]);
}

test('new code imports nothing from src/', () => {
  const offenders = [];
  for (const dir of NEW_CODE) {
    for (const file of codeFiles(dir)) {
      if (RETIRED.has(file)) continue;
      for (const spec of specifiers(file)) if (spec.includes('src/lib')) offenders.push(`${file} → ${spec}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('shared modules import only each other', () => {
  const shared = resolve(ROOT, 'frontend/lib/shared');
  const files = codeFiles('frontend/lib/shared');
  assert.ok(files.length > 0, 'frontend/lib/shared holds the moved modules');
  const offenders = [];
  for (const file of files) {
    for (const spec of specifiers(file)) {
      if (spec.startsWith('node:')) continue;
      if (!spec.startsWith('.')) { offenders.push(`${file} → ${spec}`); continue; }
      const target = resolve(dirname(join(ROOT, file)), spec);
      if (relative(shared, target).startsWith('..')) offenders.push(`${file} → ${spec}`);
    }
  }
  assert.deepEqual(offenders, []);
});
