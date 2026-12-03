import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileRunFolder } from '../../src/lib/server/native-learning/run-folder.ts';

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'run-folder-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}


test('compiles only AGENTS.md, with a canonical hash of its relative path and bytes', async t => {
  const rules = ['Use a concrete bridge', 'Hide answers from givens'];
  const dir = await scratch(t);
  const first = await compileRunFolder(dir, { rules });
  const second = await compileRunFolder(await scratch(t), { rules: [...rules].reverse() });
  assert.deepEqual(first, second);
  assert.deepEqual(first.files, ['AGENTS.md']);
  assert.deepEqual(await readdir(dir), ['AGENTS.md']);
  const guidance = await readFile(join(dir, 'AGENTS.md'), 'utf8');
  assert.equal(first.hash, createHash('sha256').update(JSON.stringify([['AGENTS.md', guidance]])).digest('hex'));
  assert.match(guidance, /Level 5[\s\S]*Level 4[\s\S]*Use a concrete bridge/);
  assert.notEqual((await compileRunFolder(await scratch(t), { rules: [...rules, 'A new approved rule'] })).hash, first.hash);
});

test('enforces the 100-rule and 32,000 UTF-8 byte limits before writing', async t => {
  const rules = Array.from({ length: 100 }, (_, i) => 'Rule ' + i);
  await compileRunFolder(await scratch(t), { rules });
  const dir = await scratch(t);
  for (const overflow of [[...rules, 'One extra rule'], ['א'.repeat(16001)]]) {
    await assert.rejects(compileRunFolder(dir, { rules: overflow }), /native_feedback_policy_limit/);
    assert.deepEqual(await readdir(dir), []);
  }
});
