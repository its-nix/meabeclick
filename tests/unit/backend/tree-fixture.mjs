// A small signed-off master tree for the backend tests (not a test file itself).
import { STRANDS } from '../../../frontend/lib/tree/master.ts';

const skill = (key, placements) => ({ key, title: key, basic: true, placements });
const topic = (key, strand, emoji, needs, skills) => ({ key, title: key, strand, emoji, needs, skills });

export const fixture = () => ({
  format: 'meabeclick.master-tree', formatVersion: 1, version: 1,
  reviewed: { by: 'Test', date: '2026-12-19' },
  strands: STRANDS.map(s => ({ ...s })),
  topics: [
    topic('num.band', 'numbers', '🔢', [], [skill('num.band.a', [{ grade: 3 }, { grade: 4 }])]),
    topic('alg.base', 'algebra', '🧱', [], [skill('alg.base.a', [{ grade: 7 }]), skill('alg.base.b', [{ grade: 7 }])]),
    topic('alg.mid', 'algebra', '🪜', ['alg.base'], [skill('alg.mid.a', [{ grade: 8 }])]),
    topic('alg.top', 'algebra', '🏔️', ['alg.mid'], [skill('alg.top.a', [{ grade: 9 }]), skill('alg.top.b', [{ grade: 9 }])]),
    topic('geo.only', 'geometry', '📐', [], [skill('geo.only.a', [{ grade: 8 }])]),
    topic('dat.only', 'data', '📊', [], [skill('dat.only.a', [{ grade: 8 }])]), // the validator wants every strand used
    topic('hs.five', 'functions', '🚀', ['geo.only'], [skill('hs.five.a', [{ grade: 10, level: 5 }])]),
    topic('hs.four', 'functions', '📈', ['hs.five', 'alg.top'], [
      skill('hs.four.a', [{ grade: 10, level: 4 }, { grade: 10, level: 5 }]),
      skill('hs.four.b', [{ grade: 11, level: 5 }]),
    ]),
  ],
});

export const unsigned = () => ({ ...fixture(), reviewed: null });

export const ev = (id, nodeKey, color, day) =>
  ({ id, nodeKey, color, at: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z` });
