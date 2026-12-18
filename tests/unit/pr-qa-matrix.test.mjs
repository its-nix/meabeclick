import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JOURNEYS } from '../../scripts/pr-qa/catalog.mjs';

/** Next.js pages and route handlers under frontend/app, as URL paths with parameter names erased. */
function nextRoutes(dir = fileURLToPath(new URL('../../frontend/app/', import.meta.url)), segments = [], out = { pages: new Set(), handlers: [] }) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('_')) continue;
      const group = entry.name.startsWith('(') && entry.name.endsWith(')');
      nextRoutes(`${dir}/${entry.name}`, group ? segments : [...segments, entry.name], out);
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(entry.name)) out.pages.add(normalRoute(segments));
    else if (/^route\.(ts|js)$/.test(entry.name)) out.handlers.push(segments);
  }
  return out;
}
const normalRoute = segments => '/' + segments.map(segment => segment.startsWith('[') ? '[]' : segment).join('/');
const routeSegments = route => route === '/' ? [] : route.slice(1).split('/');
/** Whether a route handler's segments serve `route`, including an optional or required catch-all. */
function handles(handler, route) {
  const wanted = routeSegments(route);
  for (const [index, segment] of handler.entries()) {
    if (segment.startsWith('[[...')) return wanted.length >= index;
    if (segment.startsWith('[...')) return wanted.length > index;
    if (index >= wanted.length || (!segment.startsWith('[') && segment !== wanted[index])) return false;
  }
  return wanted.length === handler.length;
}

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
/** The browser checks CI runs: every Playwright spec (test:qa), and each browser script a workflow runs directly or through a package script. */
function browserChecks() {
  const scripts = JSON.parse(read('package.json')).scripts;
  const workflows = ['deploy.yml', 'next-frontend.yml'].map(name => read(`.github/workflows/${name}`)).join('\n');
  const commands = [...workflows.matchAll(/npm run (test:[\w:]+)/g)].map(match => scripts[match[1]] ?? '').join('\n') + '\n' + workflows;
  const files = new Set([...commands.matchAll(/node (tests\/browser\/[\w-]+\.mjs)/g)].map(match => match[1]));
  for (const name of readdirSync(new URL('../../tests/qa/', import.meta.url))) if (name.endsWith('.mjs')) files.add(`tests/qa/${name}`);
  return [...files].map(read).join('\n');
}
/** Pages CI opens without writing their path as a literal. */
const REACHED_WITHOUT_LITERAL = new Map([
  ['/', 'opened as the bare base URL'],
  ['/onboarding', 'google-onboarding.mjs follows the sign-in redirect there'],
  ['/onboarding/submit', 'the /onboarding form posts to it in google-onboarding.mjs'],
]);
const pattern = route => new RegExp('^' + route.split('/').map(segment => segment.startsWith('[') ? '[^/]+'
  : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/') + '/?$');

test('catalog page claims are backed by a browser check that CI runs', () => {
  const browser = browserChecks();
  const visited = [...browser.matchAll(/['"`](\/[a-z][^'"`?#\s]*)/g)].map(match => match[1].replace(/\$\{[^}]*\}/g, 'x'));
  const checked = route => REACHED_WITHOUT_LITERAL.has(route) || visited.some(path => pattern(route).test(path));
  const next = nextRoutes();
  for (const journey of JOURNEYS) for (const route of journey.routes) {
    if (route.startsWith('/api/') || route.startsWith('/auth/')) continue;
    const page = next.pages.has(normalRoute(routeSegments(route)));
    const source = new URL(`../../src/routes${route === '/' ? '' : route}/`, import.meta.url);
    const endpoint = next.handlers.some(handler => handles(handler, route))
      || ['ts', 'js'].some(extension => existsSync(new URL(`+server.${extension}`, source)));
    if (page || !endpoint) assert.ok(checked(route), `no browser page check: ${route}`);
  }
});
