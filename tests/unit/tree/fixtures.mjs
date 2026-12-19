// Shared fixtures for the tree tests (not a test file itself).
import { STRANDS } from '../../../frontend/lib/tree/master.ts';

const topic = (key, strand, grade, needs) => ({
  key, title: key, strand, emoji: '🧩', needs,
  skills: [{ key: `${key}.s`, title: key, basic: false, placements: [grade >= 10 ? { grade, level: 5 } : { grade }] }],
});
export const fixture = () => ({
  format: 'meabeclick.master-tree', formatVersion: 1, version: 1, reviewed: null, strands: STRANDS.map(s => ({ ...s })),
  topics: [
    topic('A', 'functions', 11, ['B', 'C']),
    topic('B', 'functions', 10, ['D']),
    topic('C', 'functions', 10, ['B']),
    topic('D', 'algebra', 9, []),
  ],
});
