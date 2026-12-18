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
  // Characters, not UTF-16 units: the textarea's maxLength is only a loose backstop.
  assert.match(formFile(), /Array\.from\(text\)\.length/);
  // Over the limit nothing is cut: the count turns red and sending is disabled.
  assert.match(formFile(), /setMessage\(event\.target\.value\)/);
  assert.doesNotMatch(formFile(), /slice\(0, MESSAGE_MAX\)/);
  assert.match(formFile(), /const tooLong = used > MESSAGE_MAX;/);
  assert.match(formFile(), /!sending && !tooLong && message\.trim\(\)\.length > 0/);
  assert.match(formFile(), /<bdi>\{used\}<\/bdi>/);
  assert.match(formFile(), /<textarea[^>]*maxLength=\{MESSAGE_MAX \* 2\}/s);
  assert.doesNotMatch(formFile(), /message\.length\}/);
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

  // The input sits inside a wrapper that is hidden from assistive tech and
  // clipped in place: never display:none (bots skip those), never off-screen.
  const wrapper = form.match(/<div aria-hidden="true"([^>]*)>\s*<label[^>]*>[^<]*<\/label>\s*(<input[^>]*name="hp_field"[^>]*\/>)\s*<\/div>/s);
  assert.ok(wrapper, 'honeypot input is inside an aria-hidden wrapper with its own label');
  const [, wrapperAttrs, input] = wrapper;
  assert.match(wrapperAttrs, /pointer-events-none/);
  assert.match(wrapperAttrs, /overflow-hidden/);
  assert.match(wrapperAttrs, /opacity-0/);
  assert.match(wrapperAttrs, /clip-path/);
  assert.match(input, /tabIndex=\{-1\}/);
  assert.match(input, /autoComplete="off"/);
  assert.match(input, /type="text"/);
  assert.doesNotMatch(wrapperAttrs, /display:\s*none|(?<![\w-])hidden(?![\w-])|-9999|left-\[|right-\[/);
  assert.doesNotMatch(form, /name="website"|website|name="url"/i);
  // Only the honeypot is hidden; the real fields are not.
  assert.equal(form.match(/aria-hidden="true"/g).length, 1);
  // It is what the route reads: the request body carries the typed value.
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

  assert.match(footer, /\{ href: "\/feedback", label: "משוב" \}/);
  assert.equal(footer.match(/<a key=\{href\}/g).length, 1, 'one anchor definition for all footer links');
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

for (const [name, privacy] of [['Next', nextPrivacy], ['Svelte', sveltePrivacy]]) {
  test(`the ${name} privacy page lists the feedback form under what we collect and calls it optional`, () => {
    const src = privacy();
    const collect = src.slice(src.indexOf('<h2>איזה מידע אנחנו אוספים</h2>'), src.indexOf('<h2>למה אנחנו משתמשים במידע</h2>'));

    assert.match(collect, /<h3>הודעת משוב שאתם בוחרים לשלוח<\/h3>/);
    assert.match(collect, /לא מבקש שם או פרטי קשר/);
    assert.match(collect, /לא נשמרים בו כתובת IP/);
    // The transfers list is introduced as required-for-service plus the optional feedback.
    assert.match(src, /וכן הודעת משוב\s+שאתם בוחרים לשלוח:/);
  });
}

test('the Svelte and Next privacy pages carry the same feedback wording', () => {
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\{" "\}/g, ' ').replace(/\s+/g, ' ').trim();
  // The piece of `src` that starts at `from` and ends at the first `to` after it.
  const piece = (src, from, to) => {
    const start = src.indexOf(from);
    assert.ok(start >= 0, `missing ${from}`);
    return text(src.slice(start, src.indexOf(to, start)));
  };
  for (const [from, to] of [
    ['<strong>GitHub</strong>', '</li>'],
    ['<strong>הודעות משוב</strong>', '</li>'],
    ['<h3>הודעת משוב שאתם בוחרים לשלוח</h3>', '</p>'],
    ['<strong>עודכן לאחרונה:</strong>', '</p>'],
  ]) {
    assert.equal(piece(nextPrivacy(), from, to), piece(sveltePrivacy(), from, to), from);
  }
});

test('the privacy copy still names the endpoint the Svelte side mirrors', () => {
  assert.match(sveltePrivacy(), /api\/feedback/);
});
