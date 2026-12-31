// The page part of a lesson activity. build.mjs puts it in every page; SKILL.md explains how to use it.
// Drawing helpers: each returns an SVG string. Colours: var(--c1) blue, --c2 orange, --c3 green, each with a pale "b".
const svg = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-hidden="true">${body}</svg>`;
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" text-anchor="${o.at ?? 'middle'}" style="font-size:${o.size ?? 18}px;font-weight:${o.bold ? 700 : 400};fill:${o.color ?? 'var(--ink)'}">${s}</text>`;
const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step + 1e-9) + 1 }, (_, i) => +(a + i * step).toFixed(6));
const minus = n => String(+(+n).toFixed(3)).replace('-', '−');

/** The number with its sign, for the middle of a formula: signed(3) is '+ 3', signed(-1) is '− 1'. */
const signed = n => `${n < 0 ? '−' : '+'} ${minus(Math.abs(n))}`;

/** Rows of dots. split: dots after this one in a row are orange. gap lines can be tapped with pick. */
function dots(rows, cols, { split = 0, pick = false, labels = true } = {}) {
  const s = Math.min(34, 560 / (cols + 1)), x0 = 60, w = x0 + cols * s + (split ? 14 : 0) + 20, h = rows * s + (labels ? 44 : 14);
  const x = c => x0 + (c - .5) * s + (split && c > split ? 14 : 0), y = r => (r - .5) * s + 8;
  let b = '';
  for (const r of range(1, rows)) for (const c of range(1, cols)) {
    const two = split && c > split, q = s * .36;
    b += two ? `<rect x="${x(c) - q}" y="${y(r) - q}" width="${2 * q}" height="${2 * q}" rx="3" fill="var(--c2)"/>` : `<circle cx="${x(c)}" cy="${y(r)}" r="${q}" fill="var(--c1)"/>`;
  }
  if (pick) for (const c of range(1, cols - 1)) b += `<rect data-pick="${c}" x="${x(c) + s / 2 - 7}" y="2" width="14" height="${rows * s + 12}" fill="transparent"/>`;
  if (labels) {
    b += text(26, rows * s / 2 + 14, rows, { bold: 1 });
    b += split ? text((x(1) + x(split)) / 2, rows * s + 36, split, { bold: 1, color: 'var(--c1)' }) + text((x(split + 1) + x(cols)) / 2, rows * s + 36, cols - split, { bold: 1, color: 'var(--c2)' }) : text((x(1) + x(cols)) / 2, rows * s + 36, cols, { bold: 1 });
  }
  return svg(Math.max(w, 420), h, `<g transform="translate(${Math.max(0, (420 - w) / 2)} 0)">${b}</g>`);
}

/** A rectangle for a × b, cut into parts: area([20, 3], [4]), or with letters area(['x', 3], ['x', 2]). tell(i, j) writes inside a part. */
function area(across, down, tell = () => '') {
  const name = v => (typeof v === 'number' ? minus(v) : v), size = v => (typeof v === 'number' ? Math.abs(v) : 7);
  const sum = a => a.reduce((p, q) => p + size(q), 0), W = 460, grid = [...across, ...down].every(Number.isInteger) && sum(across) <= 30 && sum(down) <= 15;
  const H = grid ? Math.min(260, Math.max(70, W / sum(across) * sum(down))) : Math.min(230, Math.max(90, 62 * down.length + 30));
  // Whole numbers that fit show their squares. Small parts stay wide enough to read, so the drawing is not to scale when the parts are very different.
  const sizes = (a, len) => { const raw = a.map(v => Math.max(size(v) / sum(a), grid ? .1 : .22)); return raw.map(v => v / sum(raw) * len); };
  const ws = sizes(across, W), hs = sizes(down, H), fill = ['var(--c1b)', 'var(--c2b)', 'var(--c3b)'];
  let b = '', y = 34;
  down.forEach((d, j) => {
    let x = 60;
    b += text(36, y + hs[j] / 2 + 7, name(d), { bold: 1 });
    across.forEach((a, i) => {
      if (!j) b += text(x + ws[i] / 2, 24, name(a), { bold: 1 });
      b += `<rect x="${x}" y="${y}" width="${ws[i]}" height="${hs[j]}" fill="${fill[(i + j) % 3]}" stroke="var(--ink)" stroke-width="2"/>`;
      if (grid) b += `<path d="${range(1, a - 1).map(k => `M${x + ws[i] * k / a} ${y}v${hs[j]}`).join('')}${range(1, d - 1).map(k => `M${x} ${y + hs[j] * k / d}h${ws[i]}`).join('')}" stroke="var(--ink)" stroke-opacity=".25"/>`;
      const s = String(tell(i, j) ?? '');
      if (s) b += (grid ? `<rect x="${x + ws[i] / 2 - s.length * 7 - 5}" y="${y + hs[j] / 2 - 15}" width="${s.length * 14 + 10}" height="30" rx="4" fill="#fff"/>` : '') + text(x + ws[i] / 2, y + hs[j] / 2 + 8, s, { bold: 1, size: 22 });
      x += ws[i];
    });
    y += hs[j];
  });
  return svg(560, H + 44, b);
}

/** A number line. marks: [{at, label}]; jumps: [{from, to, label}]; pick: ticks can be tapped. */
function numberLine(from, to, { step = 1, marks = [], jumps = [], pick = false, label = step } = {}) {
  const X = v => 30 + (v - from) / (to - from) * 580, y = jumps.length ? 110 : 60;
  let b = `<path d="M12 ${y}H628m-9-6l9 6-9 6" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
  for (const v of range(from, to, step)) {
    b += `<path d="M${X(v)} ${y - 7}v14" stroke="var(--ink)" stroke-width="2"/>`;
    if (Math.abs((v - from) / label - Math.round((v - from) / label)) < 1e-6) b += text(X(v), y + 30, minus(v));
    if (pick) b += `<circle data-pick="${v}" cx="${X(v)}" cy="${y}" r="${Math.min(28, 290 * step / (to - from))}" fill="transparent"/>`;
  }
  for (const j of jumps) {
    const m = (X(j.from) + X(j.to)) / 2, up = Math.min(76, 24 + Math.abs(X(j.to) - X(j.from)) / 3), d = j.to > j.from ? -1 : 1;
    b += `<path d="M${X(j.from)} ${y - 9}Q${m} ${y - 2 * up + 14} ${X(j.to)} ${y - 9}m${7 * d} ${-9}l${-7 * d} 9l${2 * d} -11" fill="none" stroke="var(--c2)" stroke-width="3"/>` + text(m, y - up - 6, j.label ?? '', { bold: 1, color: 'var(--c2)' });
  }
  for (const m of marks) b += `<circle cx="${X(m.at)}" cy="${y}" r="7" fill="var(--c1)"/>` + text(X(m.at), y - 16, m.label ?? '', { bold: 1, color: 'var(--c1)' });
  return svg(640, y + 42, b);
}

/** Axes with graphs and points: plane({ x: [-6, 6], y: [-6, 6], fns: [x => x * x], points: [{ x: 0, y: 0, label: 'A' }] }) */
function plane({ x = [-6, 6], y = [-6, 6], fns = [], points = [], pick = false } = {}) {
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
  return svg(S + 56, S + 34, b);
}

/** A bar cut into equal parts, some coloured: strip(8, 3). Several bars: strip(8, 3, { under: [[4, 1]] }) */
function strip(parts, full, { under = [], labels = [] } = {}) {
  const all = [[parts, full], ...under], x0 = labels.length ? 90 : 10, W = 610 - x0;
  return svg(620, all.length * 66 + 6, all.map(([n, k], r) => range(1, n).map(i => `<rect x="${x0 + (i - 1) * W / n}" y="${r * 66 + 6}" width="${W / n}" height="50" fill="${i <= k ? `var(--c${r % 3 + 1})` : '#fff'}" stroke="var(--ink)" stroke-width="2"/>`).join('') + (labels[r] ? text(44, r * 66 + 38, labels[r], { bold: 1 }) : '')).join(''));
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
  let at = 0, step = 0, done = false, v = {}, picked = null;
  const ltr = s => `<bdi dir="ltr">${s}</bdi>`, rich = s => String(s ?? '').replace(/`([^`]+)`/g, (_, m) => ltr(m));
  const say = (cls, head, more = '') => { $('say').className = `say ${cls}`; $('say').innerHTML = rich(head) + (more ? `<p>${rich(more)}</p>` : ''); };
  const picture = () => {
    const t = a.tasks[at], d = t.steps ? t.steps[step].draw ?? t.draw : t.draw;
    $('pic').innerHTML = d ? typeof d === 'function' ? d(t.steps ? step : v, done) : d : '';
    for (const e of $('pic').querySelectorAll('[data-pick]')) {
      if (!t.pick || done) { e.remove(); continue; }
      e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', e.dataset.pick);
      e.onclick = () => { picked = e.dataset.pick; for (const o of $('pic').querySelectorAll('.on')) o.classList.remove('on'); e.classList.add('on'); };
      e.onkeydown = k => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); e.onclick(); } };
    }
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
  const missed = () => {
    tries[at]++;
    say('no', tries[at] === 1 ? 'עוד לא. נסו שוב.' : 'עדיין לא.', a.tasks[at].hint);
    if (tries[at] === 2) button('הצגת הדרך', () => solved(false), true);
  };
  const unread = () => say('', 'כתבו מספר, למשל `7` או `1/2`.');
  function open(i) {
    at = i; step = 0; done = false; picked = null; tries[i] = 0;
    const t = a.tasks[i];
    v = Object.fromEntries((t.sliders ?? []).map(s => [s.name, s.start]));
    $('ask').innerHTML = rich(t.ask); $('act').innerHTML = ''; say('', '');
    $('math').innerHTML = t.fill ? t.fill.replace(/\[([^\]]+)\]/g, '<input type="text" inputmode="text" autocomplete="off" aria-label="השלימו">') : rich(t.show ? t.show(v) : '');
    if (t.steps) {
      const go = n => {
        step = n; picture(); $('math').innerHTML = rich(t.steps[n].math); say('', t.steps[n].say); $('act').innerHTML = '';
        if (n || i) button('הקודם', () => (n ? go(n - 1) : open(i - 1)), true);
        if (n < t.steps.length - 1) button('הבא', () => go(n + 1)); else { state[i] = 'ok'; bar(); ahead(); }
      };
      go(0);
    } else {
      picture();
      if (t.fill) {
        const boxes = [...$('math').querySelectorAll('input')], right = blanksOf(t.fill).map(num);
        button('בדיקה', () => {
          const got = boxes.map(b => num(b.value));
          if (got.includes(null)) return unread();
          boxes.forEach((b, k) => { b.className = same(got[k], right[k]) ? 'yes' : 'no'; });
          return got.every((g, k) => same(g, right[k])) ? solved() : missed();
        });
      } else if (t.choices) {
        const box = document.createElement('div'); box.className = 'choices'; $('act').append(box);
        t.choices.forEach((c, k) => { const b = document.createElement('button'); b.innerHTML = rich(c); b.onclick = () => (k === t.right ? solved() : (b.className = 'no', b.disabled = true, missed())); box.append(b); });
      } else if (t.sliders) {
        for (const s of t.sliders) {
          const l = document.createElement('label'); l.className = 'slide';
          l.innerHTML = `<span>${rich(s.label ?? s.name)}</span><input type="range" min="${s.min}" max="${s.max}" step="${s.step ?? 1}" value="${s.start}"><output>${minus(s.start)}</output>`;
          l.querySelector('input').oninput = e => { v[s.name] = +e.target.value; l.querySelector('output').textContent = minus(v[s.name]); $('math').innerHTML = rich(t.show ? t.show(v) : ''); picture(); };
          $('act').append(l);
        }
        button('בדיקה', () => (t.goal(v) ? solved() : missed()));
      } else if (t.pick !== undefined) {
        button('בדיקה', () => (picked === null ? say('', 'סמנו מקום בציור.') : picked === String(t.pick) ? solved() : missed()));
      } else {
        const b = document.createElement('input'); b.type = 'text'; b.autocomplete = 'off'; b.setAttribute('aria-label', 'התשובה'); b.style.width = '6em'; $('act').append(b);
        const check = () => { const g = num(b.value); return g === null ? unread() : same(g, t.answer) ? solved() : missed(); };
        b.onkeydown = e => { if (e.key === 'Enter') check(); };
        button('בדיקה', check);
      }
      if (i) button('הקודם', () => open(i - 1), true);
    }
    bar();
  }
  function end() {
    const own = a.tasks.filter((t, i) => !t.steps && state[i] === 'ok').length, all = a.tasks.filter(t => !t.steps).length;
    $('ask').textContent = 'סיכום'; $('math').innerHTML = ''; $('pic').innerHTML = ''; $('act').innerHTML = '';
    at = -1; bar();
    say('', `נפתרו בניסיון הראשון: ${own} מתוך ${all}.`, a.remember);
    button('התחלה מחדש', () => { state.fill(''); open(0); }, true);
  }
  $('head').textContent = `${a.title} · ${a.minutes} דקות`;
  open(0);
}
