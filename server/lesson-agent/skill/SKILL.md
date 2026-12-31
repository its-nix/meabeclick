---
name: lesson-visuals
description: Build the interactive activities of a מאה בקליק math lesson, with the site's look and logo. Use for every visual in a lesson, in an event or when the tutor asks for one.
---

# Lesson activities

An activity is a page where the student **does** something and finds out at once whether it is right. You write
the tasks and the drawings. The kit brings the look, the logo, the checking, the hints and the buttons.

## Make one

1. Write `lessons/<lesson>/visuals/<n>.js`: one call to `activity({...})`.
2. `node ~/.codex/skills/lesson-visuals/build.mjs lessons/<lesson>/visuals/<n>.js` checks it and writes `<n>.html`.
   It solves your calculations again. Fix what it names; never remove a task or a proof to make it pass.
3. Look at every drawing: run the same command with `--sheet` and pass what it prints to `html_preview`. Each drawing
   is there before and after solving. Look for text that is cut, overlaps or has a line through it, a drawing that gives the answer away,
   and drawings that all look the same.
4. Preview `<n>.html` too, at width 390 for a phone, and show it with `html_render`. Pass the file's text as `html`, in one script, without
   typing it again: `const r = await tools.exec_command({cmd: "cat …/1.html", max_output_tokens: 60000})`, then use `r.output`.

## Choose what the student does

Pick the kind by the thinking you want. **No two activities in a lesson look or work the same**, and the
same drawing with other numbers counts as the same.

| The student | Kind | Good for |
|---|---|---|
| finds out how something behaves | `sliders` with a goal | what each number in `y = a(x − p)² + q` does |
| points at the right place | `pick` | where to split, the vertex, a number on the line |
| sees a way of solving | `steps` | one worked example, before practice of the same kind |
| fills in the way, not only the end | `fill` | `80 : 10 × 3 = [8] × 3 = [24]` |
| decides and explains | `choices` | find the mistake, which is larger, which way fits. Wrong choices are real mistakes |
| solves alone | `answer` | word problems, the last check |

**One activity in every lesson is for finding out**: `sliders` that the student moves while the drawing follows, before you
explain the rule. For a parabola: move `p` until the vertex lands on the marked point, and say what changed.

One activity has 4–5 tasks that get harder, and may mix kinds. At least two are solved by the student, not watched.
Leave the drawing out of a task that is only a calculation: a boat with a number on it teaches nothing.

## The file

```js
activity({
  title: 'כמה זה 30%?', minutes: 10,
  remember: 'קודם מוצאים 10%, ואז כופלים.',        // the line in the summary
  tasks: [
    { ask: 'חתכנו פס של `80` ל־10 חלקים שווים. כמה חלקים הם `30%`?',
      draw: (_, done) => strip(10, done ? 3 : 0), choices: ['3', '8', '30'], right: 0,
      hint: 'כל הפס הוא `100%`. כמה אחוזים יש בחלק אחד?', why: 'בכל חלק `10%`, ולכן `30%` הם 3 חלקים.' },
    { ask: 'השלימו את הדרך.', draw: strip(10, 3), fill: '80 : 10 × 3 = [8] × 3 = [24]', hint: '…', why: '…' },
    { ask: 'חולצה עלתה `120` ש״ח ונתנו `15%` הנחה. כמה ש״ח ירדו?', answer: 18, proof: '120*10/100 + 120*5/100', hint: '…', why: '…' },
  ],
});
```

Every task except `steps` needs `ask`, `hint` (helps after a first mistake, without the answer) and `why` (the way, in one or two lines), and exactly one of:

- `fill`: a line with `[blanks]`. When it is all numbers, the sides are checked. With letters, add `proof: ['7 − 4', …]`, one calculation for each blank.
- `answer` with `proof`: the same number, worked out another way.
- `choices: ['…', '…']` with `right: 0`, the place of the correct one.
- `pick`: the `data-pick` value to tap in the drawing.
- `sliders: [{ name: 'a', label: 'a', min: -3, max: 3, step: 1, start: 0 }]` with `goal: v => v.a === 2`, `solution: { a: 2 }` and `show: v => …`, the line under the drawing. `signed(v.q)` writes `+ 3` or `− 1` inside a formula.

Worked example: `{ ask, steps: [{ say, math, draw }, …] }`.

`draw` is a string, or a function `(v, done)`: `v` holds the sliders, `done` is true once solved, so the drawing can then show
the answer. Before that it must not. Text in backticks is written left to right: use them for every formula and number with a sign.

## Drawings

- `dots(rows, cols, { split, pick })` rows of dots, cut after a column
- `area([20, 3], [4], (i, j) => '…')` a rectangle for multiplication, with its squares when they fit, also with letters: `area(['x', 3], ['x', 2])`. The third argument writes inside the parts
- `numberLine(from, to, { step, label, marks: [{ at, label }], jumps: [{ from, to, label }], pick })`
- `plane({ x, y, fns: [x => …], points: [{ x, y, label }], pick })` axes, graphs, points. `pick` values are `'2,-1'`
- `strip(8, 3, { under: [[4, 1]], labels })` bars for fractions, ratios and percent
- Anything else: `svg(width, height, '…')` with `text(x, y, 'A', { bold: true })`. Geometry, a balance scale, a table, a ball's path: draw what the
  problem is about. Colours: `var(--c1)`, `var(--c2)`, `var(--c3)`, pale `var(--c1b)`…, `var(--ink)`. Difference shows in shape too, never only in colour.

## Words

Hebrew, plural or neutral, short. No praise and no exclamation marks: the kit says "נכון." The student's name stays out of the page.

The tutor copies drawings into Notability, so everything that matters, and the logo, is inside the white card. Do not move or cover the logo.
