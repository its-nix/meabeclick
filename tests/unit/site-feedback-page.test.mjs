import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Production serves pages from the Next app in frontend/. The Svelte privacy
// page is kept in step with the Next one (the two copies must not drift).
const read = (path) => readFileSync(path, 'utf8');
const pageFile = () => code(read('frontend/app/feedback/page.tsx'));
// Comments are explanation, not behaviour: strip them before matching code.
const code = (src) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const formFile = () => code(read('frontend/app/feedback/feedback-form.tsx'));
const both = () => `${pageFile()}\n${formFile()}`;
const nextPrivacy = () => read('frontend/app/privacy/page.tsx');
const sveltePrivacy = () => read('src/routes/privacy/+page.svelte');

test('the feedback page caps the message and warns against personal details', () => {
  const src = both();

  assert.match(formFile(), /const MESSAGE_MAX = 2000;/);
  assert.match(formFile(), /<textarea[^>]*maxLength=\{MESSAGE_MAX\}/s);
  assert.match(src, /מספרי טלפון/);
  assert.doesNotMatch(src, /type="email"/);
  assert.doesNotMatch(src, /type="tel"/);
});

test('the textarea has a visible label and the page is a RTL Hebrew legal-shell page', () => {
  const form = formFile();

  assert.match(form, /<label htmlFor="feedback-message"/);
  assert.match(form, /<textarea[^>]*id="feedback-message"/s);
  assert.match(pageFile(), /LegalPage/);
  assert.match(pageFile(), /export const metadata/);
});

test('the feedback page has a honeypot a visitor cannot reach, not named like a browser-autofill field', () => {
  const form = formFile();

  assert.match(form, /<input[^>]*name="hp_field"/s);
  const honeypot = form.match(/<input[^>]*name="hp_field"[^>]*\/>/s)?.[0] ?? '';
  assert.match(honeypot, /tabIndex=\{-1\}/);
  assert.match(honeypot, /autoComplete="off"/);
  assert.match(form, /aria-hidden="true"/);
  // Clipped in place, never display:none (bots skip those) or off-screen.
  assert.doesNotMatch(form, /display:\s*none|(?<![\w-])hidden(?![\w-])/);
  assert.doesNotMatch(form, /name="website"|website/i);
  assert.match(form, /hp_field: hpField/);
});

test('the feedback page announces the result and answers by status, not by error text', () => {
  const form = formFile();

  assert.match(form, /role="status"/);
  assert.match(form, /תודה! קיבלנו את ההודעה\./);
  assert.match(form, /response\.status === 200/);
  assert.match(form, /response\.status === 429/);
  assert.doesNotMatch(form, /\.error\b/);
  assert.match(form, /disabled=\{!canSend\}/);
  assert.match(form, /message\.trim\(\)\.length > 0/);
});

test('the page field is prefilled from ?from= only for a site path, cut to 200 characters', () => {
  const src = pageFile();

  assert.match(src, /value\.startsWith\("\/"\)/);
  assert.match(src, /split\(\/\[\?#\]\/, 1\)/);
  assert.match(src, /\.slice\(0, 200\)/);
});

test('the footer links to the feedback page and the nav name covers more than legal documents', () => {
  const footer = read('frontend/app/_public/chrome.tsx');

  assert.match(footer, /href="\/feedback">משוב<\/a>/);
  assert.match(footer, /aria-label="קישורים"/);
  assert.doesNotMatch(footer, /aria-label="מסמכים משפטיים"/);
});

test('the retired Svelte feedback page and footer link are gone', () => {
  assert.throws(() => read('src/routes/feedback/+page.svelte'), /ENOENT/);
  assert.doesNotMatch(read('src/lib/components/Footer.svelte'), /\/feedback/);
});

for (const [name, privacy] of [['Next', nextPrivacy], ['Svelte', sveltePrivacy]]) {
  test(`the ${name} privacy page discloses that feedback becomes a public GitHub issue`, () => {
    const src = privacy();

    assert.match(src, /<strong>GitHub<\/strong>/);
    assert.match(src, /<strong>ציבורית<\/strong> במאגר הקוד/);
    assert.match(src, /מספרי טלפון וכתובות\s+דואר אלקטרוני/);
    // The database copy is the raw message; only the GitHub payload is redacted.
    assert.match(src, /ההעתק במסד הנתונים נשמר כפי שנכתב, בלי הסינון, ואינו פומבי/);
  });

  test(`the ${name} privacy page lists feedback retention without inventing a period`, () => {
    const src = privacy();
    const start = src.indexOf('<h2>כמה זמן המידע נשמר</h2>');
    const section = src.slice(start, src.indexOf('<h2>הזכויות שלכם</h2>'));

    assert.ok(start > 0);
    assert.match(section, /<strong>הודעות משוב<\/strong>/);
    assert.match(section, /לא נמחק אוטומטית/);
    assert.match(section, /עד שתבקשו שנמחק אותו/);
    assert.match(section, /נשארת פומבית עד שנמחק אותה/);
    const item = section.slice(section.indexOf('<strong>הודעות משוב'));
    assert.doesNotMatch(item.slice(0, item.indexOf('</li>')), /\d/);
  });
}

test('the Svelte and Next privacy pages carry the same feedback wording', () => {
  const words = (src, from, to) => {
    const text = src.slice(src.indexOf(from)).split('</li>')[0].replace(/<[^>]+>/g, ' ').replace(/\{" "\}/g, ' ');
    return text.replace(/\s+/g, ' ').trim();
  };
  assert.equal(
    words(nextPrivacy(), '<strong>GitHub</strong>'),
    words(sveltePrivacy(), '<strong>GitHub</strong>'),
  );
  assert.equal(
    words(nextPrivacy(), '<strong>הודעות משוב</strong>'),
    words(sveltePrivacy(), '<strong>הודעות משוב</strong>'),
  );
});

test('the privacy copy still names the endpoint the Svelte side mirrors', () => {
  assert.match(sveltePrivacy(), /api\/feedback/);
});
