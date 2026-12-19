// The Codex runner for structured generation, against stub `codex` scripts the tests write themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexArgs, codexModel } from '../../../../frontend/lib/server/ai/codex.ts';
import { ModelError } from '../../../../frontend/lib/server/ai/engine.ts';

/** Writes a stub codex whose body sees `out` (the path after -o), `input` (stdin) and `args`. */
function stub(body) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-stub-'));
  const bin = join(dir, 'codex');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const out = args[args.indexOf('-o') + 1];
let input = '';
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', () => { ${body} });
`);
  chmodSync(bin, 0o755);
  return { bin, home: mkdtempSync(join(tmpdir(), 'codex-home-')) };
}
const model = (s, extra = {}) => codexModel({ env: { PATH: process.env.PATH, CODEX_BIN: s.bin, CODEX_HOME: s.home, ...extra }, model: null, effort: 'medium' });
const ask = (m, timeoutMs = 5000) => m.generate({ prompt: 'שלום', schema: { type: 'object' }, timeoutMs });
const failsWith = code => e => e instanceof ModelError && e.code === code;

test('the prompt goes in on stdin and the answer comes from the output file', async () => {
  const s = stub("fs.writeFileSync(out, JSON.stringify({ echo: input }));");
  assert.deepEqual(await ask(model(s)), { echo: 'שלום' });
});

test('Codex runs read-only, without tools or the web', () => {
  assert.deepEqual(codexArgs('/t', { model: null, effort: 'medium' }), [
    'exec', '-C', '/t', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="medium"',
    '--output-schema', '/t/schema.json', '-o', '/t/answer.json', '-',
  ]);
  assert.deepEqual(codexArgs('/t', { model: 'm1', effort: 'low' }).slice(-3), ['-m', 'm1', '-']);
});

test('the output schema is strict', async () => {
  const s = stub("const a = args[args.indexOf('--output-schema') + 1]; fs.writeFileSync(out, fs.readFileSync(a));");
  const schema = { type: 'object', required: ['a'], properties: { a: { type: 'array', items: { type: 'object', properties: { b: { type: 'string' } } } } } };
  const got = await model(s).generate({ prompt: 'x', schema, timeoutMs: 5000 });
  const objects = [];
  const walk = v => { if (v && typeof v === 'object') { if (v.properties) objects.push(v); Object.values(v).forEach(walk); } };
  walk(got);
  assert.equal(objects.length, 2);
  for (const o of objects) {
    assert.equal(o.additionalProperties, false);
    assert.deepEqual(o.required, Object.keys(o.properties));
  }
});

test('a timeout kills the run and says so', async () => {
  const s = stub('setTimeout(() => {}, 10000);');
  await assert.rejects(ask(model(s), 200), failsWith('engine-timeout'));
});

test('credentials and quota failures are told apart', async () => {
  await assert.rejects(ask(model(stub("console.log(\"You've hit your usage limit\"); process.exit(1);"))), failsWith('engine-quota'));
  await assert.rejects(ask(model(stub("console.error('Not logged in'); process.exit(1);"))), failsWith('engine-auth'));
  await assert.rejects(ask(model(stub("console.error('boom'); process.exit(2);"))), failsWith('engine-failed'));
});

test('an answer that is not JSON is bad output', async () => {
  await assert.rejects(ask(model(stub("fs.writeFileSync(out, 'not json');"))), failsWith('bad-output'));
  await assert.rejects(ask(model(stub("fs.writeFileSync(out, 'x'.repeat(300 * 1024));"))), failsWith('bad-output'));
  await assert.rejects(ask(model(stub(''))), failsWith('no-output'));
});

test('a missing binary is engine-missing', async () => {
  await assert.rejects(ask(model({ bin: join(tmpdir(), 'no-such-codex-binary'), home: mkdtempSync(join(tmpdir(), 'codex-home-')) })), failsWith('engine-missing'));
});

test('the app\'s secrets never reach the model', async () => {
  const s = stub('fs.writeFileSync(out, JSON.stringify(Object.keys(process.env)));');
  const keys = await ask(model(s, { SESSION_SECRET: 's' }));
  assert.ok(keys.includes('CODEX_HOME'));
  assert.ok(!keys.includes('SESSION_SECRET'));
});
