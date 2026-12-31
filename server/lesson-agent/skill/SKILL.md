---
name: lesson-visuals
description: Build the interactive explanations and activities of a מאה בקליק math lesson, with the site's look and logo. Use for every visual in a lesson, in an event or when the tutor asks for one.
---

# Lesson activities

An activity is a page that **explains by moving**. The student drags the drawing or changes the numbers, and the words, the
formula and the picture all follow. Then come a few questions that answer the mistake the student really made.
You write the idea and the drawings. The kit brings the look, the logo, the sliders, the dragging, the hints and the checking.

## Make one

1. Write `lessons/<lesson>/visuals/<n>.js`: one call to `activity({...})`.
2. `node ~/.codex/skills/lesson-visuals/build.mjs lessons/<lesson>/visuals/<n>.js` checks it and writes `<n>.html`.
   It moves every slider through its values and works out every calculation again. Fix what it names; never remove a task, a
   slider or a proof to make it pass.
3. Look at every drawing: run the same command with `--sheet` and pass what it prints to `html_preview`. An explanation shows
   three pictures for each step: halfway through its movement, at its end, and with every slider at its largest. A question
   shows before and after solving. Look for text that is cut, overlaps or has a line through it, a drawing that gives the
   answer away, and drawings that all look the same.
4. Preview `<n>.html` too, at width 390 for a phone, and show it with `html_render`. Pass the file's text as `html`, in one script, without
   typing it again: `const r = await tools.exec_command({cmd: "cat …/1.html", max_output_tokens: 80000})`, then use `r.output`.

## Plan the explanation first

For each idea ask: **what could the student move, so that they would see the reason and not only the rule?** Then build that.

- One idea in 3–4 steps: what we see, taking it apart, why it works, and what happens in other cases. Each step changes one thing, and its movement *is* the explanation: the rectangle comes apart,
  the graph slides over, the pieces regroup. Do not fade text in.
- The question itself changes with the numbers: "איך מחשבים 30% מ־80?" becomes "45% מ־120" when the student moves it.
- `say` talks about what is on the screen now, with its numbers. Say something different when the case is different: exactly
  half, a negative, a remainder, an easier way for these numbers. This is where the page answers the student.
- Put a point to drag on the thing that matters (the cut, the vertex, the corner), and use the sliders for the rest.
- The same colour for the same thing in the drawing and in the formula: `c1()`, `c2()`, `c3()`.
- No two activities in a lesson look or work the same. Other numbers in the same drawing count as the same.

An activity for a new idea opens with an explanation and goes on with 2–3 questions. A warm-up and the last check are only
questions, 3–5 of them, and say `check: true`.

## The file

```js
activity({
  title: 'כמה זה 30%?', minutes: 12,
  remember: 'מוצאים 10%, ואז כופלים.',        // the line in the summary
  tasks: [
    { ask: v => `איך מוצאים \`${v.p}%\` מתוך \`${v.n}\`?`,
      sliders: [{ name: 'p', label: 'אחוז', min: 10, max: 100, step: 10, start: 30 }, { name: 'n', label: 'השלם', min: 20, max: 200, step: 10, start: 80 }],
      steps: [
        { say: v => `חותכים את \`${v.n}\` לעשרה חלקים שווים. בכל חלק \`${v.n / 10}\`, וזה \`10%\`.`,
          math: v => `${v.n} : 10 = ${c1(v.n / 10)}`,
          draw: (v, t) => svg(620, 90, range(0, 9).map(i => { const x = 10 + i * mix(55, 60, t); return `<rect x="${x}" y="20" width="55" height="50" fill="var(--c1b)" stroke="var(--c1)" stroke-width="2"/>` + (t === 1 ? text(x + 27, 52, v.n / 10) : ''); }).join('')) },
        { say: v => v.p === 50 ? 'חמישה חלקים מעשרה הם בדיוק חצי. כאן אפשר פשוט לחלק ב־2.' : v.p === 100 ? 'לקחנו את כל החלקים, ולכן זה השלם.' : `לוקחים \`${v.p / 10}\` חלקים כאלה.`,
          math: v => `${c1(v.n / 10)} × ${v.p / 10} = ${c2(v.n * v.p / 100)}`,
          draw: (v, t) => svg(620, 90, range(0, 9).map(i => { const x = 10 + i * 60, on = turn(t, i, v.p / 10) === 1; return `<rect x="${x}" y="20" width="55" height="50" fill="${on ? 'var(--c2b)' : '#fff'}" stroke="${on ? 'var(--c2)' : 'var(--c1)'}" stroke-width="2"/>` + text(x + 27, 52, v.n / 10); }).join('') + handle(10 + v.p * 6, 45, 'p', 6)) },
      ] },
    { ask: 'השלימו את הדרך.', draw: strip(10, 3), fill: '80 : 10 × 3 = [8] × 3 = [24]', see: { p: 30, n: 80 }, hint: '…', why: '…', misses: { 80: 'זה השלם. כמה יש בחלק אחד מתוך עשרה?' } },
    { ask: 'חולצה עלתה `120` ש״ח ונתנו `15%` הנחה. כמה ש״ח ירדו?', answer: 18, proof: '120*10/100 + 120*5/100',
      misses: { 102: '`102` הוא המחיר החדש. שאלו כמה ירד.', 15: '`15%` הם 15 מכל 100, וכאן יש יותר מ־100.' }, hint: '…', why: '…' },
  ],
});
```

**An explanation**: `ask`, `sliders` and `steps: [{ say, math, draw }]`. Each of them is a text, or a function of `v`, the values of the sliders.
`draw(v, t)`: `t` goes from 0 to 1 when the step opens, and is 1 whenever the student moves something. A step starts where the last one ended.
`math` may have several lines, with `\n`. `ms` is the length of the movement (1400).

**A question** needs `ask`, `hint` (helps after a first mistake, without the answer), `why` (the way, in one or two lines), and exactly one of:

- `fill`: a line with `[blanks]`. When it is all numbers, the sides are checked. With letters, add `proof: ['7 − 4', …]`, one calculation for each blank.
- `answer` with `proof`: the same number, worked out another way.
- `choices: ['…', '…']` with `right: 0`, the place of the correct one. Wrong choices are real mistakes.
- `pick`: the `data-pick` value to tap in the drawing.
- `sliders: [{ name: 'a', label: 'a', min: -3, max: 3, step: 1, start: 0 }]` with `goal: v => v.a === 2`, `solution: { a: 2 }` and `show: v => …`, the line
  under the drawing: the student builds what you ask for. `signed(v.q)` writes `+ 3` or `− 1` inside a formula.

`misses` answers the mistake itself: `{ '43': 'כפלתם רק את העשרות. מה עם היחידות?' }`, by what the student typed, chose or tapped; with sliders, a function of `v`.
Say what the number they got *is*, and send them back to the drawing. It is needed for every wrong choice, and for the likeliest wrong `answer`.

`see: { p: 30, n: 80 }` gives this question's numbers to the sliders of the explanation above it. After a second mistake a button opens the explanation with
them, so choose slider ranges that cover your questions. Add it to every question that the explanation can show.

In a question `draw` is a string, or a function `(v, done)`: `done` is true once solved, so the drawing can then show the answer. Before that it
must not. Leave the drawing out of a task that is only a calculation. Text in backticks is written left to right: use them for every formula
and number with a sign.

## Drawings

- `mix(from, to, t)` moves a value; `turn(t, i, n)` is how far along the i-th of n things is, one after another
- `handle(x, y, 'k', per, { up: 'q', perUp })` a point to drag. It moves the slider `k`; `per` is how far right the point itself goes when the value
  grows by 1, and `perUp` how far down, both in drawing units and negative the other way (the corner of a rectangle that grows downwards has a positive `perUp`, a
  point on `plane` a negative one)
- `dots(rows, cols, { split, gap, shown, pick })` rows of dots, cut after a column; `shown` of them are full
- `area([20, 3], [4], (i, j) => '…')` a rectangle for multiplication, with its squares when they fit, also with letters: `area(['x', 3], ['x', 2])`. The third argument writes inside the parts,
  and a fourth takes `{ gap, rows, full: [most columns, most rows], extra: (x, y, cell) => … }`: pull the parts away from each other, let rows appear, keep the size while a
  slider moves, and draw more (`x(c)`, `y(r)` are where column c and row r end, a good place for `handle`)
- `numberLine(from, to, { step, label, marks: [{ at, label }], jumps: [{ from, to, label }], pick, extra: (X, y) => … })`
- `plane({ x, y, fns: [x => …], points: [{ x, y, label }], pick, extra: (X, Y, unit) => … })` axes, graphs, points. `pick` values are `'2,-1'`
- `strip(8, 3, { under: [[4, 1]], labels })` bars for fractions, ratios and percent
- `range(from, to, step)`, `minus(n)`; `narrow()` is true on a phone: give your own drawing a viewBox of about 380 there and 620 otherwise
- Anything else: `svg(width, height, '…')` with `text(x, y, 'A', { bold: true })`. Geometry, a balance scale, a table, a ball's path: draw what the
  problem is about. Colours: `var(--c1)`, `var(--c2)`, `var(--c3)`, pale `var(--c1b)`…, `var(--ink)`. Difference shows in shape too, never only in colour.

## Words

Hebrew, plural or neutral, short. No praise and no exclamation marks: the kit says "נכון." The student's name stays out of the page.

The tutor copies drawings into Notability, so everything that matters, and the logo, is inside the white card. Do not move or cover the logo.
