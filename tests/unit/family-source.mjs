import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The parent view is its Next page plus the family components and copy it
 * renders through. Source-level tests that ask "does the parent page do X"
 * read the whole of it, so moving markup into a shared component does not
 * quietly turn a guard into a test of nothing.
 */
export const PARENT_FILES = ['frontend/app/app/parent/page.tsx', 'frontend/lib/family-ui.tsx', 'frontend/lib/family-client.tsx', 'src/lib/family-format.ts'];
export function parentSource(root = process.cwd()) {
  return PARENT_FILES.map(file => readFileSync(join(root, file), 'utf8')).join('\n');
}
