// Resolves the `$server/` and `$lib/` import aliases the way SvelteKit does, so a
// test can import a route module directly. Import this file before the route.
import { registerHooks } from 'node:module';

const ALIASES = [
  ['$server/', new URL('../src/lib/server/', import.meta.url)],
  ['$lib/', new URL('../src/lib/', import.meta.url)],
];

registerHooks({ resolve(specifier, context, next) {
  for (const [prefix, dir] of ALIASES) {
    if (specifier.startsWith(prefix)) return next(new URL(specifier.slice(prefix.length), dir).href, context);
  }
  return next(specifier, context);
} });
