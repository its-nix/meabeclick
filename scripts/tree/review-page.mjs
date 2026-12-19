#!/usr/bin/env node
// Render the master tree review page. Usage: node scripts/tree/review-page.mjs <out.html>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mergeTemplates } from './merge.ts';
import { renderReviewPage } from './review-page.ts';

const out = process.argv[2];
if (!out) { console.error('usage: node scripts/tree/review-page.mjs <out.html>'); process.exit(2); }
const tree = JSON.parse(readFileSync(join(import.meta.dirname, '../../templates/tree/master-tree.json'), 'utf8'));
const plans = join(import.meta.dirname, '../../templates/plans');
const templates = readdirSync(plans).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(plans, f), 'utf8')));
writeFileSync(out, renderReviewPage(tree, { templateTitles: mergeTemplates(templates).report.titles }));
console.log(`wrote ${out}`);
