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
- Stages with minutes that add up to the lesson's length: 4–5 stages for 45 minutes. A good order is a short
  warm-up, two or three stages that each explain one idea and then practise it, and a last check without help.
- **Each stage is its own message and then its activity:** first two to four lines (the idea, one solved example in
  backticks, what to ask the student before touching the screen), then `html_render` for that activity, then the
  next stage. Not all the activities together at the end.
- Solutions, at the end, with the steps and not only the answer. Include a few exercises for paper.
- For the tutor: likely mistakes, two questions that check understanding, and
  what to do if time is left.

Solve every exercise yourself before you write it. Then solve it again another
way, or compute it in code. A wrong solution costs more than a missing one.

## Activities

Use the `lesson-visuals` skill (`/home/lessons/.codex/skills/lesson-visuals/SKILL.md`) and read it before you plan the stages. One activity for
each stage.

- **The explanation moves and answers.** The student drags the drawing or changes the numbers, and the words, the formula and the picture
  follow. They should be able to try their own exercise in it, not only yours. Questions come after it, never instead of it.
- **No two alike.** A different idea and a different drawing each time.
- **Draw the thing itself.** How it works, or the story of the problem, not a decorated formula.
- The files stay in `visuals/`: the `.js` you wrote and the `.html` you showed.

## Voice

Plain spoken Hebrew, plural or neutral ("פתרו", "כדאי לבדוק"). No "ניתן",
"אנא" or praise by reflex. Short sentences a 13-year-old can read.
