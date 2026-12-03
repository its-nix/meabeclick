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

test('compiles preselected hierarchy with a canonical hash of relative paths and file bytes', async t => {
  const rules = ['Use a concrete bridge', { level: 2, scope: 'math-3u', text: 'Topic guidance' },
    { level: 3, scope: 'math-3u', text: 'Track guidance' }, 'Hide answers from givens'];
  const student = 'Learner prefers large numbers in diagrams';
  const firstDir = await scratch(t);
  const first = await compileRunFolder(firstDir, { rules, student });
  const second = await compileRunFolder(await scratch(t), { rules: [...rules].reverse(), student });
  assert.deepEqual(first, second);
  assert.deepEqual(first.files, ['.agents/skills/math-3u/SKILL.md', '.agents/skills/student/SKILL.md', 'AGENTS.md']);
  const entries = await Promise.all(first.files.map(async path => [path, await readFile(join(firstDir, path), 'utf8')]));
  assert.equal(first.hash, createHash('sha256').update(JSON.stringify(entries)).digest('hex'));
  const files = Object.fromEntries(entries);
  assert.match(files['AGENTS.md'], /Level 5[\s\S]*Level 4[\s\S]*Use a concrete bridge/);
  assert.doesNotMatch(files['AGENTS.md'], /Topic guidance|Track guidance|Learner prefers/);
  assert.match(files[first.files[0]], /^---\nname: math-3u\ndescription: .+\n---[\s\S]*Track guidance[\s\S]*Topic guidance/);
  assert.match(files[first.files[1]], /^---\nname: student\ndescription: .+\n---[\s\S]*Learner prefers/);
  for (const changed of [
    { rules: [...rules, 'A new approved rule'], student },
    { rules, student: 'Changed student guidance' },
    { rules: rules.map(rule => typeof rule === 'string' ? rule : { ...rule, scope: 'math-4u' }), student },
  ]) {
    assert.notEqual((await compileRunFolder(await scratch(t), changed)).hash, first.hash);
  }
});

test('enforces the 100-rule and 32,000 UTF-8 byte limits per file before writing', async t => {
  const rules = Array.from({ length: 100 }, (_, i) => 'Rule ' + i);
  const scoped = rules.map(text => ({ level: 2, scope: 'math-3u', text }));
  const atLimit = await compileRunFolder(await scratch(t), { rules: [...rules, ...scoped] });
  assert.equal(atLimit.files.length, 2);
  const dir = await scratch(t);
  for (const input of [
    { rules: [...rules, 'One extra rule'] },
    { rules: [...scoped, { level: 3, scope: 'math-3u', text: 'One extra track rule' }] },
    { rules: ['א'.repeat(16001)] },
    { rules: [{ level: 2, scope: 'math-3u', text: 'א'.repeat(16001) }] },
    { student: 'x'.repeat(32000) },
  ]) {
    await assert.rejects(compileRunFolder(dir, input), /native_feedback_policy_limit/);
    assert.deepEqual(await readdir(dir), []);
  }
});

test('rejects unsafe and reserved skill names', async t => {
  const dir = await scratch(t);
  for (const scope of ['../escape', 'student']) {
    await assert.rejects(compileRunFolder(dir, { rules: [{ level: 3, scope, text: 'Rule' }] }), /native_run_folder_scope/);
  }
  assert.deepEqual(await readdir(dir), []);
});
