// Checks an activity and turns it into one page with nothing to download. SKILL.md explains how to use it.
//   node build.mjs lessons/<lesson>/visuals/1.js           checks it, writes 1.html beside it
//   node build.mjs lessons/<lesson>/visuals/1.js --sheet   prints a page with every drawing, before and after solving
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url)), part = name => readFileSync(join(here, name), 'utf8');
// install.sh puts the site's logo beside this file. Still, because the drawings get copied as pictures.
const logo = () => readFileSync([join(here, 'logo.svg'), join(here, '../../../static/images/logos/logo-slate.svg')].find(existsSync), 'utf8')
  .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}|@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}|\.r\d \{[^}]*\}|\.cursor \{ animation[^}]*\}|<!--.*?-->/g, '').replace(/\s+/g, ' ');
const NUMERIC = /^[\d\s.+*/()-]+$/;
const plain = s => String(s).replaceAll('×', '*').replaceAll('·', '*').replaceAll('÷', '/').replaceAll(':', '/').replaceAll('−', '-').replaceAll('²', '**2').replaceAll('³', '**3');

/** The value of a plain calculation such as `3 × (5 + 2)`, or null when it has letters in it. */
export function value(s) {
  const e = plain(s);
  try { return NUMERIC.test(e) ? vm.runInNewContext(`(${e})`, {}, { timeout: 200 }) : null; } catch { return null; }
}

const near = (x, y) => Math.abs(x - y) < 1e-6;
/** The equalities in a text whose sides are plain numbers and are not equal. */
const untrue = s => String(s).replace(/<[^>]*>/g, '').split(/,\s|;|\s{2,}|\n|`/).filter(e => { const v = e.split('=').map(value); return v.length > 1 && !v.includes(null) && v.some(x => !near(x, v[0])); });
/** A dragged point has to stay under the finger: when its slider grows by one stop, it moves by per. */
const runaway = (draw, sliders, v, last) => {
  const find = x => [...String(draw(x, last)).matchAll(/<circle data-drag="([^"]*)" data-per="([^"]*)" data-up="([^"]*)" data-per-up="([^"]*)" cx="([^"]*)" cy="([^"]*)"/g)].map(m => m.slice(1));
  return find(v).flatMap(([drag, per, up, perUp, cx, cy], i) => [[drag, per, 4, cx, 'left or right'], [up, perUp, 5, cy, 'up or down']].filter(p => p[0]).flatMap(([name, by, at, was, way]) => {
    const s = sliders.find(o => o.name === name);
    if (!s) return [`the point to drag moves ${name}, which is not a slider`];
    const one = v[name] + (s.step ?? 1) <= s.max ? s.step ?? 1 : -(s.step ?? 1), next = find({ ...v, [name]: v[name] + one })[i];
    const moved = next ? (next[at] - was) / one : NaN;
    return Math.abs(moved - by) <= Math.abs(by) * .3 ? [] : [`dragging ${way}: ${name} moves the point by ${+moved.toFixed(1)} for each 1, but the handle says ${+(+by).toFixed(1)}, so it runs away from the finger`];
  }));
};
/** Every setting of the sliders, or an even sample when there are many. */
const settings = sliders => sliders.reduce((all, s) => {
  const n = Math.round((s.max - s.min) / (s.step ?? 1)), jump = Math.max(1, Math.ceil(n / (sliders.length > 1 ? 12 : 60)));
  const values = [...new Set([...Array.from({ length: Math.floor(n / jump) + 1 }, (_, i) => i * jump), n])].map(i => +(s.min + i * (s.step ?? 1)).toFixed(6));
  return all.flatMap(v => values.map(x => ({ ...v, [s.name]: x })));
}, [{}]);

/** Everything wrong with the activity in `source`, in words its writer can act on. */
export function problems(source) {
  let a;
  const out = [], bad = (i, why) => out.push(`${i === null ? 'activity' : `task ${i + 1}`}: ${why}`);
  const world = { collect: x => { a = x; } };
  vm.createContext(world);
  vm.runInContext(part('kit.js'), world, { timeout: 2000 });
  try { vm.runInContext(source, world, { timeout: 2000 }); } catch (e) { return [`the file does not run: ${e.message}`]; }
  if (!a) return ['the file never calls activity({...})'];
  world.a = a;
  const num = s => world.num(s);
  if (/https?:|\bimport\b|\bfetch\b/.test(source)) bad(null, 'nothing may come from the network');
  if (/\\\\?\(|\\frac|\$\$/.test(source)) bad(null, 'LaTeX does not show here; write the formula as plain text');
  if (/<\/script/i.test(source)) bad(null, 'no script tags');
  if (!a.title || !(a.minutes > 0)) bad(null, 'title and minutes are missing');
  if (!Array.isArray(a.tasks) || !a.tasks.length) return [...out, 'activity: no tasks'];
  if (a.tasks.filter(t => !t.steps).length < 2) bad(null, 'at least two tasks the student solves, besides worked steps');
  if (!a.check && !a.tasks.some(t => t.steps)) bad(null, 'nothing is explained: open with a task that has steps and sliders. Only a warm-up or a last check may do without, with check: true');
  const how = a.tasks.find(t => t.steps);
  if (how && !a.tasks.some(t => t.see)) bad(null, 'no question leads back to the explanation: add see, its numbers as slider values');
  const drawn = [];
  a.tasks.forEach((t, i) => {
    if (!t.ask) bad(i, 'ask is missing');
    const show = (d, x, done) => { try { let s; for (const w of [360, 728]) { world.innerWidth = w; s = typeof d === 'function' ? d(x, done) : d ?? ''; } if (/NaN|undefined|Infinity/.test(s)) bad(i, 'the drawing has NaN or undefined in it'); return String(s).replace(/clip\d+/g, 'clip'); } catch (e) { bad(i, `draw fails: ${e.message}`); return ''; } };
    if (t.steps) {
      if (!t.sliders?.length) return bad(i, 'an explanation needs sliders: the student changes the numbers, and the words, the formula and the drawing follow');
      const all = settings(t.sliders), read = (x, v) => { try { return String(typeof x === 'function' ? x(v) : x ?? ''); } catch (e) { return bad(i, `fails: ${e.message}`), ''; } }, at = v => Object.entries(v).map(e => e.join(' = ')).join(', ');
      const seen = t.steps.map((s, k) => {
        if (!s.say) bad(i, `step ${k + 1} says nothing`);
        const looks = [];
        for (const v of all) {
          const before = out.length, words = [read(t.ask, v), read(s.say, v), read(s.math, v)];
          for (const m of [0, .5]) show(s.draw ?? t.draw, v, m);
          looks.push([show(s.draw ?? t.draw, v, 1), words.join('|')]);
          if (words.some(w => /NaN|undefined|Infinity/.test(w))) bad(i, `step ${k + 1} has NaN or undefined in its words`);
          for (const w of words) for (const e of untrue(w)) bad(i, `step ${k + 1} is not true: ${e.trim()}`);
          if (out.length > before) { out.push(`  (with ${at(v)})`); break; }
        }
        return looks;
      });
      const alive = (n, s) => seen.some(looks => new Set(looks.filter((_, j) => all.length === looks.length && t.sliders.every(o => o === s || all[j][o.name] === all[0][o.name])).map(l => l[n])).size > 1);
      const first = Object.fromEntries(t.sliders.map(s => [s.name, s.start]));
      t.steps.forEach((s, k) => { const d = s.draw ?? t.draw; if (typeof d === 'function') try { for (const why of runaway(d, t.sliders, first, 1)) bad(i, `step ${k + 1}, ${why}`); } catch { /* reported above */ } });
      if (seen.every(looks => looks.length === all.length)) for (const s of t.sliders) if (!alive(0, s)) bad(i, `moving ${s.name} never changes the drawing`); else if (!alive(1, s)) bad(i, `moving ${s.name} never changes the words or the formula`);
      if (!t.steps.some(s => { const d = s.draw ?? t.draw; return typeof d === 'function' && show(d, all[0], .5) !== show(d, all[0], 1); })) bad(i, 'nothing moves when a step opens: use t in draw');
      drawn.push('steps');
      return;
    }
    if (t.see && (!how?.sliders || Object.keys(t.see).length !== how.sliders.length || how.sliders.some(s => !(t.see[s.name] >= s.min && t.see[s.name] <= s.max) || !near((t.see[s.name] - s.min) / (s.step ?? 1) % 1, 0)))) bad(i, 'see must give every slider of the explanation a value it can stop on');
    if (!t.hint) bad(i, 'hint is missing: what helps after a first mistake, without the answer');
    if (!t.why) bad(i, 'why is missing: the solution in one or two lines');
    for (const s of [t.why, t.fill?.replace(/[[\]]/g, ''), ...(typeof t.misses === 'object' ? Object.values(t.misses) : [])]) for (const e of untrue(s ?? '')) bad(i, `not true: ${e.trim()}`);
    const start = Object.fromEntries((t.sliders ?? []).map(s => [s.name, s.start]));
    const before = show(t.draw, start, false);
    show(t.draw, t.solution ?? start, true);
    if (t.sliders && typeof t.draw === 'function') try { for (const why of runaway(t.draw, t.sliders, start, false)) bad(i, why); } catch { /* reported above */ }
    if (before) drawn.push(before);
    const kinds = ['fill', 'choices', 'sliders', 'pick', 'answer'].filter(k => t[k] !== undefined);
    if (kinds.length !== 1) return bad(i, `exactly one of fill, choices, sliders, pick, answer (found ${kinds.join(', ') || 'none'})`);
    if (t.fill !== undefined) {
      const blanks = [...t.fill.matchAll(/\[([^\]]+)\]/g)].map(m => m[1]);
      if (!blanks.length) bad(i, 'fill has no [blank]');
      if (blanks.some(b => num(b) === null)) bad(i, 'a [blank] must be a number');
      const sides = t.fill.replace(/[[\]]/g, '').split('=').map(value);
      if (sides.length > 1 && !sides.includes(null)) { if (sides.some(s => !near(s, sides[0]))) bad(i, `the sides are not equal: ${sides.join(' = ')}`); }
      else if (t.proof === undefined) bad(i, 'add proof: a list of calculations, one for each blank');
      else if (!Array.isArray(t.proof) || t.proof.length !== blanks.length || t.proof.some((p, k) => value(p) === null || !near(value(p), num(blanks[k])))) bad(i, 'proof does not give the blanks');
    }
    if (t.answer !== undefined && (num(t.answer) === null || t.proof === undefined || value(t.proof) === null || !near(value(t.proof), num(t.answer)))) bad(i, 'answer needs a proof that gives the same number another way, such as proof: "3*5 + 3*2"');
    if (t.choices && (t.choices.length < 2 || new Set(t.choices).size !== t.choices.length || !(t.right in t.choices))) bad(i, 'choices must differ, and right is the place of the correct one, from 0');
    if (t.choices || t.answer !== undefined) {
      const wrong = t.choices?.filter((_, k) => k !== t.right), keys = Object.keys(t.misses ?? {});
      if (wrong ? wrong.some(c => !t.misses?.[c]) : !keys.length) bad(i, wrong ? 'misses must answer every wrong choice, by its own text: what went wrong in the thinking' : 'misses must answer the likeliest mistake: { 7: "…" }');
      if (keys.some(k => (wrong ? !wrong.includes(k) : num(k) === null || String(num(k)) !== k || near(num(k), num(t.answer))))) bad(i, 'a key of misses is not a wrong answer the student can give');
    }
    if (t.pick !== undefined && !before.includes(`data-pick="${t.pick}"`)) bad(i, `the drawing has nothing to tap at ${t.pick}`);
    if (t.sliders) {
      try {
        if (!t.solution || !t.goal(t.solution)) bad(i, 'solution does not reach the goal');
        if (t.goal(start)) bad(i, 'the goal is already reached at the start');
      } catch (e) { bad(i, `goal fails: ${e.message}`); }
      for (const s of t.sliders) { const k = ((t.solution?.[s.name] ?? NaN) - s.min) / (s.step ?? 1); if (!(t.solution?.[s.name] <= s.max) || !(k >= 0) || !near(k, Math.round(k))) bad(i, `slider ${s.name} cannot stop on the solution`); }
    }
  });
  if (!drawn.length) bad(null, 'no task has a drawing');
  return out;
}

const SHEET = `activity = a => { document.body.innerHTML = '<main>' + a.tasks.map((t, i) => { const v = Object.fromEntries((t.sliders ?? []).map(s => [s.name, s.start])), at = (d, x, y) => typeof d === 'function' ? d(x, y) : d ?? '', most = Object.fromEntries((t.sliders ?? []).map(s => [s.name, s.max]));
  const pics = t.steps ? t.steps.flatMap(s => [at(s.draw ?? t.draw, v, .5), at(s.draw ?? t.draw, v, 1), at(s.draw ?? t.draw, most, 1)]) : [at(t.draw, v, false), at(t.draw, t.solution ?? v, true)];
  return '<section class="card" style="padding-bottom:12px"><h1>' + (i + 1) + '. ' + (typeof t.ask === 'function' ? t.ask(v) : t.ask) + '</h1><div style="display:grid;grid-template-columns:repeat(' + (t.steps ? 3 : 2) + ',1fr);gap:12px">' + pics.map(p => '<div class="pic">' + p + '</div>').join('') + '</div></section>'; }).join('') + '</main>'; };`;

export function page(source, { sheet = false } = {}) {
  const tidy = s => s.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, '').replace(/^\s*\/\/.*\n/gm, '').replace(/^\s+/gm, '');
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>מאה בקליק</title><style>${tidy(part('kit.css'))}</style></head><body><main><section class="card"><div class="top"><span id="head"></span><span class="dots" id="dots"></span></div><h1 id="ask"></h1><div class="pic" id="pic"></div><div class="math" id="math"></div><div id="say" class="say" aria-live="polite"></div><div class="brand">${logo().trim()}<span>meabeclick.com</span></div></section><div class="act" id="act"></div></main><script>${tidy(part('kit.js'))}${sheet ? SHEET : ''}
${source}</script></body></html>`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, flag] = process.argv.slice(2), source = readFileSync(file, 'utf8'), wrong = problems(source);
  if (wrong.length) { console.error(wrong.join('\n')); process.exitCode = 1; } else if (flag === '--sheet') process.stdout.write(page(source, { sheet: true }));
  else { const out = file.replace(/\.js$/, '') + '.html'; writeFileSync(out, page(source)); console.log(`ok ${out}`); }
}
