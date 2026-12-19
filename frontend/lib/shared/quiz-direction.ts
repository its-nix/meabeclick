const hebrew = /\p{Script=Hebrew}/u;
const latinOrMath = /[\p{Script=Latin}\p{Script=Greek}\p{N}\p{Sm}]/u;

function markUnpairedBrackets(run: string) {
  const characters = run.split('');
  const open: { index: number; brace: boolean }[] = [];
  for (const { 0: bracket, index } of run.matchAll(/[()[\]{}]/gu)) {
    if ('([{'.includes(bracket)) {
      open.push({ index, brace: bracket === '{' });
    } else if (open.at(-1)?.brace === (bracket === '}')) {
      open.pop();
    } else {
      characters[index] = '\0';
      for (const entry of open.splice(0)) characters[entry.index] = '\0';
    }
  }
  for (const { index } of open) characters[index] = '\0';
  return characters.join('');
}

/** Leave Hebrew punctuation in context and isolate each Latin or math run. */
export function quizDirectionParts(text: string): { text: string; ltr: boolean }[] {
  if (!hebrew.test(text)) return [{ text, ltr: true }];

  const parts: { text: string; ltr: boolean }[] = [];
  let end = 0;
  for (const match of text.matchAll(/[^\p{Script=Hebrew}]+/gu)) {
    for (const { 0: run, index } of markUnpairedBrackets(match[0]).matchAll(/[^\0]+/gu)) {
      if (!latinOrMath.test(run)) continue;
      const first = run.search(/[\p{Script=Latin}\p{Script=Greek}\p{N}\p{Sm}([\{\-]/u);
      const trailing = run.match(/[^\p{Script=Latin}\p{Script=Greek}\p{N}\p{Sm})\]}′']*$/u)![0];
      const finish = run.length - trailing.length;
      const unit = /^[%°]/u.test(trailing) && /\p{N}$/u.test(run.slice(0, finish));
      const start = match.index + index + first;
      const next = match.index + index + finish + Number(unit);
      if (start > end) parts.push({ text: text.slice(end, start), ltr: false });
      parts.push({ text: text.slice(start, next), ltr: true });
      end = next;
    }
  }
  if (end < text.length) parts.push({ text: text.slice(end), ltr: false });
  return parts;
}
