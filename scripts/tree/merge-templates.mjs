#!/usr/bin/env node
// One-time: merge templates/plans/*.json into templates/tree/master-tree.json.
// Usage: node scripts/tree/merge-templates.mjs
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeTemplates } from './merge.ts';
import { validateMasterTree } from '../../frontend/lib/tree/validate.ts';

const root = join(import.meta.dirname, '../..');
const dir = join(root, 'templates/plans');
const templates = readdirSync(dir).filter(f => f.endsWith('.json')).sort()
  .map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const { tree, report } = mergeTemplates(templates);
mkdirSync(join(root, 'templates/tree'), { recursive: true });
writeFileSync(join(root, 'templates/tree/master-tree.json'), `${JSON.stringify(tree, null, 2)}\n`);
console.log(`topics: ${report.topicCount}, skills: ${report.skillCount}, notes: ${report.notes.length}`);
for (const note of report.notes) console.log(`  ${note}`);
const errors = validateMasterTree(tree);
for (const e of errors) console.error(`error: ${e}`);
process.exit(errors.length ? 1 : 0);
