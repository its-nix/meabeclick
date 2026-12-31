activity({
  title: 'כל הסוגים', minutes: 10, remember: 'סוף.',
  tasks: [
    { ask: 'איפה חותכים את `4 × 7`?', draw: (_, done) => dots(4, 7, { split: done ? 5 : 0, pick: true }), pick: 5, hint: 'רמז', why: '`20 + 8 = 28`' },
    { ask: v => `כמה זה \`${v.r} × ${v.c}\`?`, sliders: [{ name: 'r', label: 'שורות', min: 2, max: 6, start: 4 }, { name: 'c', label: 'בשורה', min: 11, max: 19, start: 13 }], steps: [
      { say: v => `בכל שורה \`${v.c}\`.`, math: v => `${v.c} = ${c1(10)} + ${c2(v.c - 10)}`, draw: (v, t) => area([10, v.c - 10], [v.r], () => '', { full: [19, 7], gap: 16 * t }) },
      { say: v => `יחד \`${v.r * v.c}\`.`, math: v => `${c1(v.r * 10)} + ${c2(v.r * (v.c - 10))} = ${v.r * v.c}`,
        draw: (v, t) => area([10, v.c - 10], [v.r], () => '', { full: [19, 7], gap: 16 * (1 - t), extra: (x, y, u) => handle(x(v.c) + 16 * (1 - t), y(v.r), 'c', u, { up: 'r', perUp: u }) }) },
    ] },
    { ask: 'השלימו', draw: area([20, 3], [4]), fill: '4 × 23 = 4 × [20] + 4 × [3] = [92]', see: { r: 4, c: 13 }, hint: 'רמז', why: 'כך' },
    { ask: 'מה גדול יותר?', draw: strip(8, 3, { under: [[4, 1]], labels: ['3/8', '1/4'] }), choices: ['`3/8`', '`1/4`'], right: 0, misses: { '`1/4`': 'אלה שני חלקים מתוך שמונה.' }, hint: 'רמז', why: 'כך' },
    { ask: 'קודקוד ב־`(2, −1)`', sliders: [{ name: 'p', min: -4, max: 4, start: 0 }, { name: 'q', min: -4, max: 4, start: 0 }], solution: { p: 2, q: -1 }, goal: v => v.p === 2 && v.q === -1,
      show: v => `y = (x ${signed(-v.p)})² ${signed(v.q)}`, draw: v => plane({ fns: [x => (x - v.p) ** 2 + v.q], points: [{ x: v.p, y: v.q }] }), hint: 'רמז', why: 'כך' },
    { ask: 'כמה זה `1/2 − 2`?', draw: area(['x', 3], ['x', 2], (i, j) => [['x²', '3x'], ['2x', '6']][j][i]), answer: '-1.5', proof: '1/2 − 2', misses: { 1.5: 'חסר הסימן.' }, hint: 'רמז', why: 'כך' },
  ],
});
