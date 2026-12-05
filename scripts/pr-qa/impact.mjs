import { posix } from 'node:path';
import ts from 'typescript';
import { JOURNEYS, JOURNEY_IDS } from './catalog.mjs';
import { REMOVED_ROUTES } from './removed-routes.mjs';

const SOURCE = /\.(?:[cm]?[jt]sx?|svelte|css)$/;
const GLOBAL = /^(?:package(?:-lock)?\.json|Dockerfile|\.dockerignore$|(?:ts|js)config\.json$|docker-compose(?:\.frontend)?\.yml|svelte\.config\.|vite\.config\.|src\/(?:hooks\.|app\.)|static\/|server\/(?:Caddyfile|next-frontend\.caddy)|\.github\/workflows\/|scripts\/pr-qa\/|tests\/(?:qa\/|characterization\/(?:harness|learning-fixture|fake-google)\.mjs)|playwright\.qa\.config\.|frontend\/(?:package(?:-lock)?\.json|next\.config\.|proxy\.ts|instrumentation\.ts|postcss\.config\.|tsconfig\.json|Dockerfile|components\.json|app\/(?:layout|error|not-found|forbidden|globals)\.|app\/api\/\[\.\.\.backendPath\]\/))/;
const RUNTIME = /^(?:src\/|frontend\/(?!(?:AGENTS|DESIGN)\.md$)|static\/|server\/|scripts\/|templates\/|tests\/browser\/|tests\/qa\/|\.github\/|package(?:-lock)?\.json$|Dockerfile$|docker-compose(?:\.frontend)?\.yml$|(?:svelte|vite)\.config\.|playwright\.qa\.config\.)/;

// Production serves the Next.js pages in frontend/app. Its route groups and
// optional catch-alls resolve to the same public paths the catalog lists.
const NEXT_ROUTE_ALIASES = { '/auth/google/[action]': ['/auth/google/start', '/auth/google/callback'] };
function nextRoutesOf(path) {
  if (!path.startsWith('frontend/app/')) return null;
  const name = posix.basename(path);
  if (!/^(?:page|route|layout)\.(?:[jt]sx?)$/.test(name)) return null;
  const parts = posix.dirname(path).slice('frontend/app'.length).split('/')
    .filter(part => part && !/^\(.*\)$/.test(part) && !/^\[\[\.\.\..+\]\]$/.test(part));
  // Private folders hold components. A required catch-all is the backend proxy, which GLOBAL covers.
  if (parts.some(part => part.startsWith('_') || /^\[\.\.\..+\]$/.test(part))) return null;
  const route = '/' + parts.join('/');
  return { paths: NEXT_ROUTE_ALIASES[route] ?? [route], layout: name.startsWith('layout'), page: !name.startsWith('layout') };
}
function routeOf(path) {
  const next = nextRoutesOf(path);
  if (next) return { path: next.paths[0], paths: next.paths, layout: next.layout, page: next.page };
  if (!path.startsWith('src/routes/')) return null;
  const name = posix.basename(path);
  if (!/^\+(?:page|server|layout)(?:\.server)?\.(?:svelte|[jt]s)$/.test(name)) return null;
  const parts = posix.dirname(path).slice('src/routes'.length).split('/').filter(part => part && !/^\(.*\)$/.test(part));
  return { path: '/' + parts.join('/'), layout: name.startsWith('+layout'), page: name.startsWith('+page') };
}
function importPaths(path, content, inventory) {
  const code = path.endsWith('.svelte') ? [...content.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).join('\n') : content;
  const imports = ts.preProcessFile(code, true, true).importedFiles.map(item => item.fileName);
  for (const match of content.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)) imports.push(match[1]);
  return imports.flatMap(specifier => {
    let base;
    if (specifier.startsWith('$lib/')) base = 'src/lib/' + specifier.slice(5);
    else if (specifier.startsWith('$server/')) base = 'src/lib/server/' + specifier.slice(8);
    else if (specifier.startsWith('@/') && path.startsWith('frontend/')) base = 'frontend/' + specifier.slice(2);
    else if (specifier.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(path), specifier));
    else return [];
    const candidates = [base, ...['.ts', '.tsx', '.js', '.mjs', '.svelte', '.css', '/index.ts', '/index.tsx', '/index.js'].map(extension => base + extension)];
    return candidates.filter(candidate => inventory.has(candidate));
  });
}

export function selectImpact({ changedFiles, baseFiles = {}, headFiles = {}, forceAll = false }) {
  const changed = [...new Set(changedFiles)].sort();
  const inventory = new Set([...Object.keys(baseFiles), ...Object.keys(headFiles)]);
  const reverse = new Map();
  for (const files of [baseFiles, headFiles]) for (const [path, content] of Object.entries(files)) {
    if (!SOURCE.test(path)) continue;
    for (const dependency of importPaths(path, content, inventory)) {
      if (!reverse.has(dependency)) reverse.set(dependency, new Set());
      reverse.get(dependency).add(path);
    }
  }
  const routes = new Set(), reached = new Set(changed), queue = [...changed], reasons = [];
  let full = forceAll;
  if (forceAll) reasons.push('full release/manual verification');
  for (const path of changed) if (GLOBAL.test(path)) { full = true; reasons.push(`shared infrastructure: ${path}`); }
  while (queue.length) {
    const file = queue.shift();
    const route = routeOf(file);
    if (route?.layout) {
      if (route.path === '/') { full = true; reasons.push(`global layout dependency: ${file}`); }
      for (const candidate of inventory) {
        const child = routeOf(candidate);
        if (child?.page && (route.path === '/' || child.path === route.path || child.path.startsWith(route.path + '/'))) for (const path of child.paths ?? [child.path]) routes.add(path);
      }
    } else if (route) for (const path of route.paths ?? [route.path]) routes.add(path);
    for (const parent of reverse.get(file) ?? []) if (!reached.has(parent)) { reached.add(parent); queue.push(parent); }
  }
  // Assess every changed runtime file independently. One resolved page must
  // not hide another change whose consumers cannot be inferred statically.
  for (const file of changed.filter(path => RUNTIME.test(path) && !GLOBAL.test(path))) {
    const seen = new Set(), pending = [file];
    let resolved = false;
    while (pending.length) {
      const candidate = pending.pop();
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      if (routeOf(candidate)) { resolved = true; break; }
      pending.push(...reverse.get(candidate) ?? []);
    }
    if (!resolved) { full = true; reasons.push(`unresolved runtime dependency: ${file}`); }
  }
  const runtime = full || changed.some(path => RUNTIME.test(path));
  // A route with no remaining page/server file is a deletion. It needs no
  // positive journey, but must be a declared REMOVED_ROUTE whose 404 is asserted.
  const live = new Set(Object.keys(headFiles).map(file => routeOf(file)).filter(route => route && !route.layout).flatMap(route => route.paths ?? [route.path]));
  const unmappedRoutes = [...routes].filter(route => (live.has(route) || !Object.hasOwn(REMOVED_ROUTES, route)) && !JOURNEYS.some(journey => journey.routes.includes(route))).sort();
  if (unmappedRoutes.length) { full = true; reasons.push(`unmapped route requires coverage: ${unmappedRoutes.join(', ')}`); }
  if (runtime && !routes.size && !full) { full = true; reasons.push('runtime change has no statically resolved route; expand coverage'); }
  if (!runtime) return { version: 1, mode: 'skip', changedFiles: changed, routes: [], unmappedRoutes: [], journeys: [], reasons: ['no runtime changes; UI verification explicitly skipped'] };
  const journeys = full ? [...JOURNEY_IDS] : JOURNEYS.filter(journey => journey.id === 'roles-smoke' || journey.routes.some(route => routes.has(route))).map(journey => journey.id);
  if (!reasons.length) reasons.push('static dependency impact plus declared page/API journey contracts');
  return { version: 1, mode: full ? 'full' : 'selected', changedFiles: changed, routes: [...routes].sort(), unmappedRoutes, journeys, reasons };
}
