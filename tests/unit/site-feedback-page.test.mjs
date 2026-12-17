import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = () => readFileSync('src/routes/feedback/+page.svelte', 'utf8');

test('the feedback page caps the message and warns against personal details', () => {
  const src = page();

  assert.match(src, /<textarea[^>]*maxlength="2000"/s);
  assert.match(src, /מספרי טלפון/);
  assert.doesNotMatch(src, /type="email"/);
  assert.doesNotMatch(src, /type="tel"/);
});

test('the feedback page has a honeypot a visitor cannot reach', () => {
  const src = page();

  assert.match(src, /<input[^>]*name="website"/s);
  const honeypot = src.match(/<input[^>]*name="website"[^>]*>/s)?.[0] ?? '';
  assert.match(honeypot, /tabindex="-1"/);
  assert.match(honeypot, /autocomplete="off"/);
  assert.match(src, /aria-hidden="true"/);
});

test('the feedback page announces the result and answers by status, not by error text', () => {
  const src = page();

  assert.match(src, /role="status"/);
  assert.match(src, /תודה! קיבלנו את ההודעה\./);
  assert.match(src, /r\.status === 429/);
  assert.doesNotMatch(src, /\.error\b/);
});

test('the footer links to the feedback page and the nav name covers more than legal documents', () => {
  const footer = readFileSync('src/lib/components/Footer.svelte', 'utf8');

  assert.match(footer, /<a href="\/feedback">משוב<\/a>/);
  assert.doesNotMatch(footer, /aria-label="מסמכים משפטיים"/);
});

test('the privacy page discloses that feedback becomes a public GitHub issue', () => {
  const privacy = readFileSync('src/routes/privacy/+page.svelte', 'utf8');

  assert.match(privacy, /<strong>GitHub<\/strong>/);
  assert.match(privacy, /<strong>ציבורית<\/strong> במאגר הקוד/);
  assert.match(privacy, /מספרי טלפון וכתובות\s+דואר אלקטרוני/);
  assert.match(privacy, /api\/feedback/);

  // The database copy is the raw message; only the GitHub payload is redacted.
  assert.match(privacy, /ההעתק במסד הנתונים נשמר כפי שנכתב, בלי הסינון, ואינו פומבי/);
});

test('the privacy page lists feedback retention without inventing a period', () => {
  const privacy = readFileSync('src/routes/privacy/+page.svelte', 'utf8');
  const start = privacy.indexOf('<h2>כמה זמן המידע נשמר</h2>');
  const section = privacy.slice(start, privacy.indexOf('<h2>הזכויות שלכם</h2>'));

  assert.ok(start > 0);
  assert.match(section, /<strong>הודעות משוב<\/strong>/);
  assert.match(section, /לא נמחק אוטומטית/);
  assert.match(section, /עד שתבקשו שנמחק אותו/);
  assert.match(section, /נשארת פומבית עד שנמחק אותה/);
  const item = section.slice(section.indexOf('<strong>הודעות משוב'));
  assert.doesNotMatch(item.slice(0, item.indexOf('</li>')), /\d/);
});
