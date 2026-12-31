activity({
  title: 'כל הסוגים', minutes: 10, remember: 'סוף.',
  tasks: [
    { ask: 'איפה חותכים את `4 × 7`?', draw: (_, done) => dots(4, 7, { split: done ? 5 : 0, pick: true }), pick: 5, hint: 'רמז', why: '`20 + 8 = 28`' },
    { ask: 'דוגמה', steps: [{ say: 'א', math: 'x + 3 = 5', draw: numberLine(-4, 8, { marks: [{ at: 5, label: 'כאן' }] }) }, { say: 'ב', math: 'x = 2', draw: numberLine(-4, 8, { jumps: [{ from: 5, to: 2, label: '−3' }] }) }] },
    { ask: 'השלימו', draw: area([20, 3], [4]), fill: '4 × 23 = 4 × [20] + 4 × [3] = [92]', hint: 'רמז', why: 'כך' },
    { ask: 'מה גדול יותר?', draw: strip(8, 3, { under: [[4, 1]], labels: ['3/8', '1/4'] }), choices: ['`3/8`', '`1/4`'], right: 0, hint: 'רמז', why: 'כך' },
    { ask: 'קודקוד ב־`(2, −1)`', sliders: [{ name: 'p', min: -4, max: 4, start: 0 }, { name: 'q', min: -4, max: 4, start: 0 }], solution: { p: 2, q: -1 }, goal: v => v.p === 2 && v.q === -1,
      show: v => `y = (x ${signed(-v.p)})² ${signed(v.q)}`, draw: v => plane({ fns: [x => (x - v.p) ** 2 + v.q], points: [{ x: v.p, y: v.q }] }), hint: 'רמז', why: 'כך' },
    { ask: 'כמה זה `1/2 − 2`?', draw: area(['x', 3], ['x', 2], (i, j) => [['x²', '3x'], ['2x', '6']][j][i]), answer: '-1.5', proof: '1/2 − 2', hint: 'רמז', why: 'כך' },
  ],
});
