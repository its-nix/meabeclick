# How to write a lesson

The tutor teaches in Notability, copies your visuals into it, and may open this
thread in the middle of the lesson. So: short, ready to use, easy to find.

## Start from

1. The family's files and note. If they sent exercises, the lesson is built on them.
2. `student.md`: use what worked, aim at what repeats.
3. The map: red first, then yellow. `check` topics get one quick question.

Stay inside the student's grade and level. If the request is beyond it, say so
and prepare the step that comes before.

## The lesson, in the thread

- One line: what the student will be able to do at the end.
- What you built it on, in one or two lines ("בשיעור הקודם הסימן נפל בהעברת אגפים").
- Stages with minutes that add up to the lesson's length. Each stage: a short
  explanation, one visual, and 2–3 exercises from easy to hard.
- Solutions, after all the exercises, with the steps and not only the answer.
- For the tutor: likely mistakes, two questions that check understanding, and
  what to do if time is left.

Solve every exercise yourself before you write it. Then solve it again another
way, or compute it in code. A wrong solution costs more than a missing one.

## Visuals

One visual for each idea that is easier to see than to read. Usually 2–4.

- **One idea per picture.** Draw how it works, not a decorated formula.
- **Show the steps.** Buttons for "הבא" and "הקודם" when the idea has an order; a
  slider when a number changes the picture.
- **Pictures lead, words label.** No paragraphs inside a visual.
- Hebrew, `dir="rtl"`. Formulas, number lines and axes stay `dir="ltr"`:
  numbers grow to the right.
- Noto Sans Hebrew or a system font, text at least 18px, white background and
  dark lines in both themes: it gets pasted onto a white page.
- Every state must make sense as a still picture. Keep the drawing in one box at
  most 720px wide, with the buttons outside it, so a screenshot is clean.
- One self-contained HTML page: no network, no libraries.

Check each page with `html_preview` and look at the picture: text cut, letters
or minus signs reversed, labels on top of each other. Fix, then show it with
`html_render`. Pass the page as `html`. Save the same page in `visuals/`.

## Voice

Plain spoken Hebrew, plural or neutral ("פתרו", "כדאי לבדוק"). No "ניתן",
"אנא" or praise by reflex. Short sentences a 13-year-old can read.
