import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gmailMailer, signInEmail } from '../../../frontend/lib/server/mail.ts';

test('the sign-in email carries the link and how long it works', () => {
  const link = 'https://site.example/signin/link?t=abc';
  const m = signInEmail('parent@example.com', link);
  assert.equal(m.subject, 'קישור הכניסה שלכם למאה בקליק');
  assert.equal(m.text, `שלום,\n\nזה קישור הכניסה לדף האישי שלכם במאה בקליק:\n${link}\n\nהקישור תקף ל־20 דקות ולכניסה אחת. אם לא ביקשתם אותו, אפשר להתעלם מהמייל.\n\nמאה בקליק`);
  assert.ok(m.text.includes('20 דקות'));
  assert.equal(m.to, 'parent@example.com');
  assert.match(m.html, /dir="rtl"/);
  assert.ok(m.html.includes(`<a href="${link}">`));
});

test('the HTML escapes the link', () => {
  const m = signInEmail('parent@example.com', 'https://site.example/signin/link?t=a&b=<x>');
  assert.ok(m.html.includes('t=a&amp;b=&lt;x&gt;'));
  assert.ok(!m.html.includes('<x>'));
});

test('without Gmail settings there is no mailer', () => {
  assert.equal(gmailMailer({}), null);
  assert.equal(gmailMailer({ GMAIL_USER: 'a@example.com' }), null);
  assert.notEqual(gmailMailer({ GMAIL_USER: 'a@example.com', GMAIL_APP_PASSWORD: 'x' }), null);
});
