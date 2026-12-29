#!/usr/bin/env node
// Plays the site's part for the made-up student: sends one event to a webhook and waits for the agent's callback.
//   node play.mjs <setup|booked1|report1|booked2|injected3> [webhook address]
// After setup, the student's address is kept in ~/agent/trial-address (mode 600) and used by default.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const [name, given] = process.argv.slice(2);
const saved = `${homedir()}/agent/trial-address`;
const { events, ...facts } = JSON.parse(readFileSync(new URL('./student-900.json', import.meta.url), 'utf8'));
if (!events[name]) throw new Error(`event must be one of ${Object.keys(events).join(', ')}`);

/** The same task, called on this machine instead of through T3 Connect's relay. */
const local = address => `http://127.0.0.1:3773/api/hooks/${new URL(address).pathname.split('/').slice(-2).join('/')}`;
const target = local(given ?? readFileSync(saved, 'utf8').trim());

const token = randomBytes(24).toString('hex');
const started = Date.now();
const server = createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    let m;
    try { m = JSON.parse(body); } catch { m = {}; }
    if (m.token !== token) { res.writeHead(403).end(); return; }
    res.writeHead(204).end();
    if (m.webhookUrl) writeFileSync(saved, m.webhookUrl, { mode: 0o600 });
    console.log(`${name}: ${m.status}${m.reason ? ` (${m.reason})` : ''} after ${Math.round((Date.now() - started) / 1000)} s${m.webhookUrl ? ', address saved' : ''}`);
    server.close();
    process.exitCode = m.status === 'done' ? 0 : 1;
    clearTimeout(limit);
  });
});
const limit = setTimeout(() => { console.log(`${name}: no answer after 60 min`); process.exit(1); }, 3_600_000);

server.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${server.address().port}/`;
  const body = { event: name === 'injected3' ? 'booked' : name.replace(/\d+$/, ''), ...events[name], callback: { url, token }, ...facts };
  const r = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  console.log(`${name}: sent, T3 Code answered ${r.status}`);
  if (r.status !== 202) process.exit(1);
});
