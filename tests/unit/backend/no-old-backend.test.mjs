// The old backend, its API bridge and its links are gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir, keep) {
  return readdirSync(dir, { recursive: true })
    .map((f) => join(dir, String(f)))
    .filter((f) => !/(^|\/)(node_modules|\.next)(\/|$)/.test(f) && keep(f) && statSync(f).isFile());
}

test('the old backend is gone', () => {
  for (const path of ['src', 'frontend/app/api', 'frontend/lib/api-runtime.ts', 'vite.api.config.ts']) {
    assert.equal(existsSync(path), false, path);
  }
});

test('nothing calls the old backend', () => {
  const offenders = [];
  for (const file of files('frontend', (f) => /\.(ts|tsx|mjs|js|json|md|css|yml|yaml)$|Dockerfile$/.test(f))) {
    const text = readFileSync(file, 'utf8');
    for (const word of ['backendFetch', 'MEABECLICK_NEXT_API_ENTRY', 'api-runtime', 'src/lib']) {
      if (text.includes(word)) offenders.push(`${file}: ${word}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no surviving page links to the old booking page', () => {
  const offenders = [];
  for (const dir of ['frontend/app', 'frontend/components']) {
    for (const file of files(dir, (f) => f.endsWith('.tsx'))) {
      if (readFileSync(file, 'utf8').includes('href="/booking"')) offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});
