import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const reportPath = process.argv[2];
const testExit = Number(process.argv[3]);
assert.ok(reportPath && Number.isInteger(testExit), 'Expected a report path and the test process exit code');

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const known = JSON.parse(readFileSync(new URL('../tests/next-parity-known-failures.json', import.meta.url), 'utf8'));
const key = ({ file, name }) => JSON.stringify([file, name]);
const expected = new Map();
for (const [file, tests] of Object.entries(known)) {
  for (const [name, signature] of Object.entries(tests)) {
    expected.set(key({ file: `tests/characterization/${file}`, name }), JSON.stringify(signature));
  }
}
assert.ok(report.summary?.tests > 0 && Array.isArray(report.failures), 'Next parity report is incomplete');
assert.ok(testExit === 0 || testExit === 1, `Next parity suite did not complete (exit ${testExit})`);
assert.equal(report.summary.cancelled, 0, 'Next parity suite cancelled tests');
assert.equal(report.summary.failed, report.failures.length, 'Next parity report did not capture every failed test');
assert.equal(testExit, Number(report.summary.failed > 0), 'Next parity report does not match the test exit status');

const regressions = report.failures.filter(failure =>
  failure.signature?.at(-1)?.startsWith('tests/characterization/harness.mjs:') ||
  expected.get(key(failure)) !== JSON.stringify(failure.signature));
for (const { file, name } of regressions) console.error(`${file} — ${name}`);
assert.equal(regressions.length, 0, 'Unexpected Next parity failures');
const observed = new Set(report.failures.map(key));
for (const id of expected.keys()) {
  if (observed.has(id)) continue;
  const [file, name] = JSON.parse(id);
  console.log(`Now passing: ${file} — ${name}`);
}
console.log(`${report.summary.passed} passed and ${report.failures.length} known parity failures remain`);
