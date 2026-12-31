// The page part of a lesson activity. build.mjs puts it in every page; SKILL.md explains how to use it.
// Drawing helpers: each returns an SVG string. Colours: var(--c1) blue, --c2 orange, --c3 green, each with a pale "b".
const svg = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-hidden="true">${body}</svg>`;
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" text-anchor="${o.at ?? 'middle'}" style="font-size:${o.size ?? 18}px;font-weight:${o.bold ? 700 : 400};fill:${o.color ?? 'var(--ink)'}">${s}</text>`;
const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step + 1e-9) + 1 }, (_, i) => +(a + i * step).toFixed(6));
const minus = n => String(+(+n).toFixed(3)).replace('-', '−');

/** The number with its sign, for the middle of a formula: signed(3) is '+ 3', signed(-1) is '− 1'. */
const signed = n => `${n < 0 ? '−' : '+'} ${minus(Math.abs(n))}`;

/** A drawing is laid out again for a phone, not shrunk, so its text stays readable. */
const narrow = () => globalThis.innerWidth > 0 && globalThis.innerWidth < 480;

/** Movement. t runs from 0 to 1 when a step opens. mix(0, 30, t) moves a value; turn(t, i, n) is how far along the i-th (from 0) of n things is, one after another. */
const mix = (a, b, t) => a + (b - a) * t;
const turn = (t, i, n) => Math.min(1, Math.max(0, t * n - i));

/** A coloured part of a formula, the same colour as its part of the drawing: c1(30) + ' + ' + c2(12). */
const [c1, c2, c3] = [1, 2, 3].map(k => s => `<b class="c${k}">${typeof s === 'number' ? minus(s) : s}</b>`);

/** A point to drag. It changes the slider called name; per is how many drawing units are one step of 1 (negative when it grows to the left or up). up, perUp: a second slider, for moving up and down. */
const handle = (x, y, name, per, { up = '', perUp = 0 } = {}) => `<circle cx="${x}" cy="${y}" r="11" fill="#fff" stroke="var(--c2)" stroke-width="4"/><circle data-drag="${name}" data-per="${per}" data-up="${up}" data-per-up="${perUp}" cx="${x}" cy="${y}" r="26" fill="transparent"/>`;

/** Rows of dots. shown: how many are full, the rest are hollow. split: dots after this one in a row are orange. gap lines can be tapped with pick. */
function dots(rows, cols, { split = 0, pick = false, labels = true, shown = rows * cols, gap = 14 } = {}) {
  const s = Math.min(34, (narrow() ? 300 : 560) / (cols + 1)), x0 = 60, min = narrow() ? 360 : 420, w = x0 + cols * s + (split ? gap : 0) + 20, h = rows * s + (labels ? 44 : 14);
  const x = c => x0 + (c - .5) * s + (split && c > split ? gap : 0), y = r => (r - .5) * s + 8;
  let b = '';
  for (const r of range(1, rows)) for (const c of range(1, cols)) {
    const two = split && c > split, q = s * .36, full = (r - 1) * cols + c <= shown + 1e-9;
    b += two ? `<rect x="${x(c) - q}" y="${y(r) - q}" width="${2 * q}" height="${2 * q}" rx="3" fill="${full ? 'var(--c2)' : '#fff'}" stroke="var(--c2)"/>` : `<circle cx="${x(c)}" cy="${y(r)}" r="${q}" fill="${full ? 'var(--c1)' : '#fff'}" stroke="var(--c1)"/>`;
  }
  if (pick) for (const c of range(1, cols - 1)) b += `<rect data-pick="${c}" x="${x(c) + s / 2 - 7}" y="2" width="14" height="${rows * s + 12}" fill="transparent"/>`;
  if (labels) {
    b += text(26, rows * s / 2 + 14, rows, { bold: 1 });
    b += split ? text((x(1) + x(split)) / 2, rows * s + 36, split, { bold: 1, color: 'var(--c1)' }) + text((x(split + 1) + x(cols)) / 2, rows * s + 36, cols - split, { bold: 1, color: 'var(--c2)' }) : text((x(1) + x(cols)) / 2, rows * s + 36, cols, { bold: 1 });
  }
  return svg(Math.max(w, min), h, `<g transform="translate(${Math.max(0, (min - w) / 2)} 0)">${b}</g>`);
}

let clips = 0; // several drawings may share a page, so their clip names must differ
/** A rectangle for a × b, cut into parts: area([20, 3], [4]), or with letters area(['x', 3], ['x', 2]). tell(i, j) writes inside a part.
 *  gap: pulls the parts away from each other. rows: how many rows are already there. full: [most columns, most rows], so the squares keep their size while a slider moves.
 *  extra(x, y, cell): more drawing; x(c) and y(r) are where column c and row r end. */
function area(across, down, tell = () => '', { gap = 0, rows = Infinity, full, extra } = {}) {
  const name = v => (typeof v === 'number' ? minus(v) : v), size = v => (typeof v === 'number' ? Math.abs(v) : 7);
  const sum = a => a.reduce((p, q) => p + size(q), 0), W = narrow() ? 290 : 460, grid = [...across, ...down].every(Number.isInteger) && sum(across) <= 30 && sum(down) <= 15;
  const cell = full && Math.min(W / full[0], 300 / full[1]);
  const H = grid ? (cell ? cell * sum(down) : Math.min(260, Math.max(70, W / sum(across) * sum(down)))) : Math.min(230, Math.max(90, 62 * down.length + 30));
  // Whole numbers that fit show their squares. Small parts stay wide enough to read, so the drawing is not to scale when the parts are very different.
  const sizes = (a, len) => { const raw = a.map(v => Math.max(size(v) / sum(a), cell ? 0 : grid ? .1 : .22)); return raw.map(v => v / sum(raw) * len); };
  const ws = sizes(across, cell ? cell * sum(across) : W), hs = sizes(down, H), fill = ['var(--c1b)', 'var(--c2b)', 'var(--c3b)'];
  let b = '', y = 34;
  down.forEach((d, j) => {
    let x = 60, r0 = down.slice(0, j).reduce((p, q) => p + size(q), 0);
    const seen = Math.min(1, Math.max(0, (rows - r0) / size(d)));
    if (!seen) return;
    b += text(36, y + hs[j] / 2 + 7, name(d), { bold: 1 });
    const clip = `clip${++clips}`;
    b += `<clipPath id="${clip}"><rect x="0" y="${y - 2}" width="900" height="${hs[j] * seen + (seen === 1 ? 4 : 2)}"/></clipPath><g clip-path="url(#${clip})">`;
    const top = [];
    across.forEach((a, i) => {
      if (a === 0) return;
      if (!j) top.push(text(x + ws[i] / 2, 24, name(a), { bold: 1 }));
      b += `<rect x="${x}" y="${y}" width="${ws[i]}" height="${hs[j]}" fill="${fill[(i + j) % 3]}" stroke="var(--ink)" stroke-width="2"/>`;
      if (grid) b += `<path d="${range(1, a - 1).map(k => `M${x + ws[i] * k / a} ${y}v${hs[j]}`).join('')}${range(1, d - 1).map(k => `M${x} ${y + hs[j] * k / d}h${ws[i]}`).join('')}" stroke="var(--ink)" stroke-opacity=".25"/>`;
      const s = String(tell(i, j) ?? '');
      if (s) b += (grid ? `<rect x="${x + ws[i] / 2 - s.length * 7 - 5}" y="${y + hs[j] / 2 - 15}" width="${s.length * 14 + 10}" height="30" rx="4" fill="#fff"/>` : '') + text(x + ws[i] / 2, y + hs[j] / 2 + 8, s, { bold: 1, size: 22 });
      x += ws[i] + gap;
    });
    b += '</g>' + top.join('');
    y += hs[j] + gap;
  });
  if (extra) { const u = cell || ws[0] / size(across[0]), w = cell || hs[0] / size(down[0]); b += extra(c => 60 + c * u, r => 34 + r * w, u); }
  return svg(W + 100, (cell ? cell * full[1] : H) + 44 + gap * (down.length - 1), b);
}

/** A number line. marks: [{at, label}]; jumps: [{from, to, label}]; pick: ticks can be tapped. extra(X, y): more drawing, X(5) is where 5 is. */
function numberLine(from, to, { step = 1, marks = [], jumps = [], pick = false, label = step, extra } = {}) {
  const L = narrow() ? 330 : 580, X = v => 30 + (v - from) / (to - from) * L, y = jumps.length ? 110 : 60;
  let b = `<path d="M12 ${y}H${L + 48}m-9-6l9 6-9 6" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
  while (label > 0 && L / (to - from) * label < 9 * Math.max(minus(from).length, minus(to).length) + 8) label *= 2;
  for (const v of range(from, to, step)) {
    b += `<path d="M${X(v)} ${y - 7}v14" stroke="var(--ink)" stroke-width="2"/>`;
    if (Math.abs((v - from) / label - Math.round((v - from) / label)) < 1e-6) b += text(X(v), y + 30, minus(v));
    if (pick) b += `<circle data-pick="${v}" cx="${X(v)}" cy="${y}" r="${Math.min(28, L / 2 * step / (to - from))}" fill="transparent"/>`;
  }
  for (const j of jumps) {
    const m = (X(j.from) + X(j.to)) / 2, up = Math.min(76, 24 + Math.abs(X(j.to) - X(j.from)) / 3), d = j.to > j.from ? -1 : 1;
    b += `<path d="M${X(j.from)} ${y - 9}Q${m} ${y - 2 * up + 14} ${X(j.to)} ${y - 9}m${7 * d} ${-9}l${-7 * d} 9l${2 * d} -11" fill="none" stroke="var(--c2)" stroke-width="3"/>` + text(m, y - up - 6, j.label ?? '', { bold: 1, color: 'var(--c2)' });
  }
  for (const m of marks) b += `<circle cx="${X(m.at)}" cy="${y}" r="7" fill="var(--c1)"/>` + text(X(m.at), y - 16, m.label ?? '', { bold: 1, color: 'var(--c1)' });
  if (extra) b += extra(X, y);
  return svg(L + 60, y + 42, b);
}

/** Axes with graphs and points: plane({ x: [-6, 6], y: [-6, 6], fns: [x => x * x], points: [{ x: 0, y: 0, label: 'A' }] }) */
function plane({ x = [-6, 6], y = [-6, 6], fns = [], points = [], pick = false, extra } = {}) {
  const S = 360, X = v => 24 + (v - x[0]) / (x[1] - x[0]) * S, Y = v => 16 + (y[1] - v) / (y[1] - y[0]) * S, gap = r => Math.max(1, Math.ceil((r[1] - r[0]) / 12));
  const px = Math.min(Math.max(0, x[0]), x[1]), py = Math.min(Math.max(0, y[0]), y[1]);
  let b = '';
  for (const v of range(Math.ceil(x[0] / gap(x)) * gap(x), x[1], gap(x))) b += `<path d="M${X(v)} 16v${S}" stroke="var(--rule)"/>` + (v ? text(X(v), Y(py) + 17, minus(v), { size: 13 }) : '');
  for (const v of range(Math.ceil(y[0] / gap(y)) * gap(y), y[1], gap(y))) b += `<path d="M24 ${Y(v)}h${S}" stroke="var(--rule)"/>` + (v ? text(X(px) - 7, Y(v) + 5, minus(v), { size: 13, at: 'end' }) : '');
  b += `<path d="M24 ${Y(py)}h${S + 8}M${X(px)} ${S + 16}V8" stroke="var(--ink)" stroke-width="2"/>` + text(S + 40, Y(py) + 5, 'x') + text(X(px) + 14, 14, 'y');
  fns.forEach((f, i) => {
    let d = '', pen = 'M';
    for (let k = 0; k <= 400; k++) {
      const u = x[0] + k / 400 * (x[1] - x[0]), v = f(u);
      if (Number.isFinite(v) && v >= y[0] && v <= y[1]) { d += `${pen}${X(u).toFixed(1)} ${Y(v).toFixed(1)}`; pen = 'L'; } else pen = 'M';
    }
    b += `<path d="${d}" fill="none" stroke="var(--c${i % 3 + 1})" stroke-width="3.5"/>`;
  });
  if (pick) for (const u of range(Math.ceil(x[0]), x[1])) for (const v of range(Math.ceil(y[0]), y[1])) b += `<circle data-pick="${u},${v}" cx="${X(u)}" cy="${Y(v)}" r="${S / (x[1] - x[0]) / 2.2}" fill="transparent"/>`;
  for (const p of points) b += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="6" fill="var(--c2)"/>` + text(X(p.x) + 10, Y(p.y) - 10, p.label ?? '', { at: 'start', bold: 1 });
  if (extra) b += extra(X, Y, S / (x[1] - x[0]));
  return svg(S + 56, S + 34, b);
}

/** A bar cut into equal parts, some coloured: strip(8, 3). Several bars: strip(8, 3, { under: [[4, 1]] }) */
function strip(parts, full, { under = [], labels = [] } = {}) {
  const all = [[parts, full], ...under], x0 = labels.length ? 90 : 10, W = (narrow() ? 370 : 610) - x0;
  return svg(W + x0 + 10, all.length * 66 + 6, all.map(([n, k], r) => range(1, n).map(i => `<rect x="${x0 + (i - 1) * W / n}" y="${r * 66 + 6}" width="${W / n}" height="50" fill="${i <= k ? `var(--c${r % 3 + 1})` : '#fff'}" stroke="var(--ink)" stroke-width="2"/>`).join('') + (labels[r] ? text(44, r * 66 + 38, labels[r], { bold: 1 }) : '')).join(''));
}

/** 3, −3, 1.5, 1,5 and 1/2 all count. Anything else is null, so an empty or odd answer is not marked wrong. */
function num(s) {
  const t = String(s).replace(/\s/g, '').replace(/[−–]/g, '-').replace(',', '.'), f = t.match(/^(-?\d+)\/(\d+)$/);
  return f ? +f[2] ? f[1] / f[2] : null : /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? +t : null;
}
const same = (a, b) => a !== null && Math.abs(a - b) < 1e-6;
const blanksOf = fill => [...fill.matchAll(/\[([^\]]+)\]/g)].map(m => m[1]);

function activity(a) {
  if (globalThis.collect) return globalThis.collect(a); // build.mjs reads the activity this way
  const $ = id => document.getElementById(id), tries = a.tasks.map(() => 0), state = a.tasks.map(() => '');
  let at = 0, step = 0, done = false, v = {}, picked = null, t = 1, clock = 0;
  const read = x => (typeof x === 'function' ? x(v) : x ?? '');
  const ltr = s => `<bdi dir="ltr">${s}</bdi>`, rich = s => String(s ?? '').replace(/`([^`]+)`/g, (_, m) => ltr(m));
  const say = (cls, head, more = '') => { $('say').className = `say ${cls}`; $('say').innerHTML = rich(head) + (more ? `<p>${rich(more)}</p>` : ''); };
  const picture = () => {
    const q = a.tasks[at], d = q.steps ? q.steps[step].draw ?? q.draw : q.draw;
    $('pic').innerHTML = typeof d === 'function' ? d(v, q.steps ? t : done) : d ?? '';
    for (const e of $('pic').querySelectorAll('[data-pick]')) {
      if (q.pick === undefined || done) { e.remove(); continue; }
      e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', e.dataset.pick);
      e.onclick = () => { picked = e.dataset.pick; for (const o of $('pic').querySelectorAll('.on')) o.classList.remove('on'); e.classList.add('on'); };
      e.onkeydown = k => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); e.onclick(); } };
    }
  };
  /** Everything that depends on the numbers: the question, the drawing, the formula and the words. */
  const refresh = () => {
    const q = a.tasks[at], s = q.steps?.[step];
    $('ask').innerHTML = rich(read(q.ask)); picture();
    if (s) { $('math').innerHTML = lines(read(s.math)); say('', read(s.say)); } else if (q.show && !q.fill) $('math').innerHTML = rich(q.show(v));
  };
  const lines = m => String(m).split('\n').map(l => `<div>${rich(l)}</div>`).join('');
  const set = (name, x) => {
    const s = a.tasks[at].sliders.find(o => o.name === name), k = s.step ?? 1;
    v[name] = +Math.min(s.max, Math.max(s.min, s.min + Math.round((x - s.min) / k) * k)).toFixed(6);
    const e = document.querySelector(`[data-name="${name}"]`);
    e.querySelector('input').value = v[name]; e.querySelector('output').textContent = minus(v[name]);
    cancelAnimationFrame(clock); t = 1; refresh();
  };
  const sliders = q => { for (const s of q.sliders ?? []) {
    const l = document.createElement('label'); l.className = 'slide'; l.dataset.name = s.name;
    l.innerHTML = `<span>${rich(s.label ?? s.name)}</span><input type="range" min="${s.min}" max="${s.max}" step="${s.step ?? 1}" value="${v[s.name]}"><output>${minus(v[s.name])}</output>`;
    l.querySelector('input').oninput = e => set(s.name, +e.target.value);
    $('act').append(l);
  } };
  $('pic').onpointerdown = e => {
    const h = e.target.closest?.('[data-drag]'); if (!h || done) return;
    const { drag, per, up, perUp } = h.dataset, k = 1 / $('pic').querySelector('svg').getScreenCTM().a, from = { ...v }, x = e.clientX, y = e.clientY;
    e.preventDefault(); $('pic').setPointerCapture(e.pointerId);
    $('pic').onpointermove = m => { set(drag, from[drag] + (m.clientX - x) * k / per); if (up) set(up, from[up] + (m.clientY - y) * k / perUp); };
    $('pic').onpointerup = $('pic').onpointercancel = () => { $('pic').onpointermove = null; };
  };
  /** Plays the opening movement of a step. */
  const play = () => {
    cancelAnimationFrame(clock);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { t = 1; return refresh(); }
    const ms = a.tasks[at].steps[step].ms ?? 1400; let t0;
    t = 0; refresh();
    const tick = now => { t0 ??= now; const u = Math.min(1, (now - t0) / ms); t = u * u * (3 - 2 * u); picture(); if (u < 1) clock = requestAnimationFrame(tick); };
    clock = requestAnimationFrame(tick);
  };
  const bar = () => { $('dots').innerHTML = a.tasks.map((_, i) => `<i class="${state[i]}${i === at ? ' now' : ''}"></i>`).join(''); };
  const button = (label, fn, alt) => { const b = document.createElement('button'); b.textContent = label; if (alt) b.className = 'alt'; b.onclick = fn; $('act').append(b); return b; };
  const ahead = () => { if (at < a.tasks.length - 1) button('הבא', () => open(at + 1)); else button('סיכום', end); };
  const solved = (own = true) => {
    const t = a.tasks[at];
    done = true;
    if (!state[at]) state[at] = own && !tries[at] ? 'ok' : 'late';
    document.querySelectorAll('.math input').forEach((e, i) => { e.value = blanksOf(t.fill)[i]; e.className = 'yes'; e.disabled = true; });
    if (t.solution && !own) { v = { ...t.solution }; }
    $('act').innerHTML = ''; picture(); bar();
    say(own ? 'yes' : '', own ? 'נכון.' : 'כך פותרים:', t.why);
    if (at) button('הקודם', () => open(at - 1), true);
    ahead();
  };
  /** got: what the student answered. misses says what went wrong for the mistakes the lesson expects. */
  const missed = got => {
    const q = a.tasks[at], own = typeof q.misses === 'function' ? q.misses(v) : [].concat(got ?? []).map(g => q.misses?.[g]).find(Boolean);
    tries[at]++; state[at] ||= 'late';
    say('no', tries[at] === 1 ? 'עוד לא. נסו שוב.' : 'עדיין לא.', own || q.hint);
    if (tries[at] === 2) {
      const back = at, how = a.tasks.findIndex(x => x.steps);
      if (q.see && how >= 0) button('לראות את זה בהסבר', () => open(how, { see: q.see, back }));
      button('הצגת הדרך', () => solved(false), true);
    }
  };
  const unread = () => say('', 'כתבו מספר, למשל `7` או `1/2`.');
  /** see, back: a question sends the student to the explanation with its own numbers, and back. */
  function open(i, { see, back } = {}) {
    cancelAnimationFrame(clock);
    at = i; step = 0; done = false; picked = null; tries[i] = 0; t = 1;
    const q = a.tasks[i];
    v = Object.fromEntries((q.sliders ?? []).map(s => [s.name, see?.[s.name] ?? s.start]));
    $('act').innerHTML = ''; say('', '');
    $('math').innerHTML = q.fill ? q.fill.replace(/\[([^\]]+)\]/g, '<input type="text" inputmode="text" autocomplete="off" aria-label="השלימו">') : '';
    if (q.steps) {
      const go = n => {
        step = n; $('act').innerHTML = ''; sliders(q); play();
        if (n || (i && back === undefined)) button('הקודם', () => (n ? go(n - 1) : open(i - 1)), true);
        button('שוב', play, true);
        if (n < q.steps.length - 1) button('הבא', () => go(n + 1)); else { state[i] = 'ok'; bar(); if (back === undefined) ahead(); }
        if (back !== undefined) button('חזרה לשאלה', () => open(back));
      };
      go(0);
    } else {
      refresh();
      if (q.fill) {
        const boxes = [...$('math').querySelectorAll('input')], right = blanksOf(q.fill).map(num);
        button('בדיקה', () => {
          const got = boxes.map(b => num(b.value));
          if (got.includes(null)) return unread();
          boxes.forEach((b, k) => { b.className = same(got[k], right[k]) ? 'yes' : 'no'; });
          return got.every((g, k) => same(g, right[k])) ? solved() : missed(boxes.filter((_, k) => !same(got[k], right[k])).map(b => String(num(b.value))));
        });
      } else if (q.choices) {
        const box = document.createElement('div'); box.className = 'choices'; $('act').append(box);
        q.choices.forEach((c, k) => { const b = document.createElement('button'); b.innerHTML = rich(c); b.onclick = () => (k === q.right ? solved() : (b.className = 'no', b.disabled = true, missed(c))); box.append(b); });
      } else if (q.sliders) {
        sliders(q);
        button('בדיקה', () => (q.goal(v) ? solved() : missed()));
      } else if (q.pick !== undefined) {
        button('בדיקה', () => (picked === null ? say('', 'סמנו מקום בציור.') : picked === String(q.pick) ? solved() : missed(picked)));
      } else {
        const b = document.createElement('input'); b.type = 'text'; b.autocomplete = 'off'; b.setAttribute('aria-label', 'התשובה'); b.style.width = '6em'; $('act').append(b);
        const check = () => { const g = num(b.value); return g === null ? unread() : same(g, num(q.answer)) ? solved() : missed(String(g)); };
        b.onkeydown = e => { if (e.key === 'Enter') check(); };
        button('בדיקה', check);
      }
      if (i) button('הקודם', () => open(i - 1), true);
    }
    bar();
  }
  function end() {
    const own = a.tasks.filter((t, i) => !t.steps && state[i] === 'ok').length, all = a.tasks.filter(t => !t.steps).length;
    cancelAnimationFrame(clock); $('ask').textContent = 'סיכום'; $('math').innerHTML = ''; $('pic').innerHTML = ''; $('act').innerHTML = '';
    at = -1; bar();
    say('', `נפתרו בניסיון הראשון: ${own} מתוך ${all}.`, a.remember);
    button('התחלה מחדש', () => { state.fill(''); open(0); }, true);
  }
  $('head').textContent = `${a.title} · ${a.minutes} דקות`;
  let wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== wide && at >= 0) { wide = innerWidth; picture(); } });
  open(0);
}
