/**
 * The page Lior or Nikol reads end to end before signing off the master tree
 * (plan 1, task 6). One self-contained HTML document, no scripts.
 */
import { STRANDS, questionnaireLevel, type ExamEntry, type MasterTopic, type MasterTree, type Placement } from '../../frontend/lib/tree/master.ts';
import { unfoldStrand, type DisplayNode } from '../../frontend/lib/tree/unfold.ts';

const LETTERS = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב'];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function gradeRange(t: MasterTopic): string {
  const grades = t.skills.flatMap(s => s.placements.map(p => p.grade));
  const lo = Math.min(...grades), hi = Math.max(...grades);
  const levels = [...new Set(t.skills.flatMap(s => s.placements.flatMap(p => p.level ? [p.level] : [])))].sort();
  const range = lo === hi ? `כיתה ${LETTERS[lo]}` : `כיתה ${LETTERS[lo]}–${LETTERS[hi]}`;
  return levels.length ? `${range} · ${levels.join('/')} יח״ל` : range;
}
const exam = (e: ExamEntry) =>
  `<div class="exam">${questionnaireLevel(e.questionnaire)} יח״ל · שאלון ${esc(e.questionnaire)} · ${e.scope === 'excluded' ? 'מחוץ לחומר' : 'מוגבל'}: ${esc(e.note)}</div>`;
const placement = (p: Placement) => p.level ? `כיתה ${LETTERS[p.grade]} · ${p.level} יח״ל` : `כיתה ${LETTERS[p.grade]}`;

export interface ReviewOptions {
  /** Template titles per topic or skill key (MergeReport.titles); those that differ from the tree's are shown. */
  templateTitles?: Record<string, string[]>;
}

/** A trailing "(… מחוץ לחומר …)" in a template title; the tree keeps it in a skill's exam entries instead. */
const EXAM_NOTE = /\s*\([^()]*מחוץ לחומר[^()]*\)\s*$/;

type Ctx = { byKey: Map<string, MasterTopic>; titles: Record<string, string[]> };

function others(ctx: Ctx, key: string, current: string): string {
  const alt = (ctx.titles[key] ?? []).filter(x => x.replace(EXAM_NOTE, '') !== current);
  return alt.length ? `<div class="alt">שמות בתבניות: ${alt.map(esc).join(' · ')}</div>` : '';
}

function detail(t: MasterTopic, ctx: Ctx): string {
  const { byKey } = ctx;
  const skills = t.skills.map(s => `<tr><td>${esc(s.title)}${others(ctx, s.key, s.title)}`
    + `${(s.exam ?? []).map(exam).join('')}${s.gloss ? `<div class="gloss">${esc(s.gloss)}</div>` : ''}</td>`
    + `<td>${s.placements.map(placement).map(esc).join('<br>')}</td><td class="basic">${s.basic ? '✓' : ''}</td></tr>`).join('');
  const needs = t.needs.length
    ? t.needs.map(k => { const n = byKey.get(k); return `<a href="#topic-${esc(k)}">${esc(n ? `${n.emoji} ${n.title}` : k)}</a>`; }).join(' · ')
    : '—';
  const notes = t.notes?.length ? `<ul class="notes">${t.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  return `<details><summary>${t.skills.length} מיומנויות</summary>${others(ctx, t.key, t.title)}`
    + `<table><thead><tr><th>מיומנות</th><th>כיתה ורמה</th><th>משחק</th></tr></thead><tbody>${skills}</tbody></table>`
    + `<p class="needs">נבנה על: ${needs}</p>${notes}<p class="key">${esc(t.key)}</p></details>`;
}

function node(n: DisplayNode, ctx: Ctx): string {
  const t = ctx.byKey.get(n.topicKey)!;
  const label = `<span class="bubble">${esc(t.emoji)}</span><span class="title">${esc(t.title)}</span><span class="grade">${esc(gradeRange(t))}</span>`;
  if (n.copy) return `<li class="copy" data-topic="${esc(t.key)}"><a href="#topic-${esc(t.key)}">${label}<span class="link">🔗</span></a></li>`;
  const children = n.children.length ? `<ul>${n.children.map(c => node(c, ctx)).join('')}</ul>` : '';
  return `<li id="topic-${esc(t.key)}" data-topic="${esc(t.key)}"><div class="row">${label}</div>${detail(t, ctx)}${children}</li>`;
}

export function renderReviewPage(tree: MasterTree, opts: ReviewOptions = {}): string {
  const byKey = new Map(tree.topics.map(t => [t.key, t]));
  const ctx: Ctx = { byKey, titles: opts.templateTitles ?? {} };
  const skillCount = tree.topics.reduce((n, t) => n + t.skills.length, 0);
  const basicCount = tree.topics.reduce((n, t) => n + t.skills.filter(s => s.basic).length, 0);
  const sections = STRANDS.map(s => {
    const count = tree.topics.filter(t => t.strand === s.key).length;
    return `<section id="strand-${s.key}"><h2>${esc(s.title)} <small>${count} נושאים</small></h2>`
      + `<ul class="tree">${unfoldStrand(tree, s.key).map(n => node(n, ctx)).join('')}</ul></section>`;
  }).join('');
  const nav = STRANDS.map(s => `<a href="#strand-${s.key}">${esc(s.title)}</a>`).join('');
  const status = tree.reviewed ? `אושר על ידי ${esc(tree.reviewed.by)} ב-${esc(tree.reviewed.date)}` : 'טרם אושר';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>עץ המתמטיקה לבדיקה</title>
<meta name="claude:search" content="A review page for a school mathematics topic tree, grades 1 to 12, in Hebrew. Each strand is shown as a nested tree of emoji topics with their skills, grades and prerequisite links. A reviewer reads it end to end and notes changes before sign-off. Similar to a curriculum map or skill tree.">
<style>
:root{--bg:#faf8f3;--fg:#1d1f23;--muted:#6b6f76;--card:#fff;--line:#e3ded3;--accent:#2f6f4f}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#16181b;--fg:#ece9e2;--muted:#a3a7ad;--card:#202328;--line:#34383e;--accent:#7cc39b}}
:root[data-theme="dark"]{--bg:#16181b;--fg:#ece9e2;--muted:#a3a7ad;--card:#202328;--line:#34383e;--accent:#7cc39b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Heebo,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:26px;margin:0 0 4px}
.lead{color:var(--muted);margin:0 0 16px}
.ask{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:0 0 16px}
.ask li{margin:2px 0}
nav{display:flex;flex-wrap:wrap;gap:8px;position:sticky;top:0;background:var(--bg);padding:8px 0;z-index:1}
nav a{border:1px solid var(--line);border-radius:999px;padding:4px 12px;color:var(--fg);text-decoration:none;background:var(--card)}
h2{font-size:20px;margin:28px 0 8px}
h2 small{color:var(--muted);font-weight:400;font-size:14px}
ul.tree,ul.tree ul{list-style:none;margin:0;padding:0}
ul.tree ul{padding-inline-start:22px;border-inline-start:2px solid var(--line);margin-inline-start:18px}
li{margin:6px 0}
.row,li.copy>a{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.bubble{width:34px;height:34px;border-radius:50%;background:var(--card);border:1.5px solid var(--line);display:inline-flex;align-items:center;justify-content:center;font-size:18px;flex:none}
.title{font-weight:600}
.grade{color:var(--muted);font-size:13px}
li.copy>a{color:var(--muted);text-decoration:none}
li.copy .bubble{border-style:dashed}
li.copy .title{font-weight:400}
details{margin:4px 0 4px 0;padding-inline-start:42px}
summary{cursor:pointer;color:var(--accent);font-size:14px}
table{border-collapse:collapse;width:100%;margin:6px 0;background:var(--card);border:1px solid var(--line);border-radius:8px;font-size:14px}
th,td{text-align:start;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600}
td.basic{text-align:center;color:var(--accent);font-weight:700}
.gloss{color:var(--muted);font-size:12px;direction:ltr;text-align:right}
.needs{font-size:14px;margin:4px 0}
.needs a{color:var(--accent)}
.notes{color:#b4542f;font-size:14px}
.alt{color:var(--muted);font-size:13px}
.exam{color:#b4542f;font-size:12px}
.key{color:var(--muted);font-size:12px;direction:ltr;text-align:right;margin:2px 0}
:target>.row .title{background:#f2c94c55;border-radius:4px}
</style></head><body><main>
<h1>עץ המתמטיקה לבדיקה</h1>
<p class="lead">גרסה ${tree.version} · ${tree.topics.length} נושאים · ${skillCount} מיומנויות · ${basicCount} מסומנות למשחק · ${status}</p>
<div class="ask"><b>מה לבדוק:</b><ul>
<li>שם הנושא והאימוג׳י שלו.</li><li>באיזה תחום הוא יושב.</li><li>על מה הוא נבנה (הקווים בעץ).</li>
<li>הכיתה והרמה של כל מיומנות.</li><li>"שמות בתבניות" = ניסוח אחר של אותו נושא בתבנית של רמה אחרת. בחרו את הניסוח הטוב.</li><li>סימון ✓ = מיומנות פשוטה שמקבלת משחק קצר אוטומטי.</li></ul>
נושא שמופיע ביותר ממקום אחד מסומן 🔗 ומקשר לעותק הראשי. סמנו מה לשנות והחזירו ל-Lior.</div>
<nav>${nav}</nav>
${sections}
</main></body></html>
`;
}
