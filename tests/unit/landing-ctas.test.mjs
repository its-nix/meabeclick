// tests/unit/landing-ctas.test.mjs
//
// Task 4 of the marketing-funnel plan (docs/superpowers/specs/
// 2026-09-24-marketing-funnel-design.md): both /booking buttons on the
// landing page are relabelled, each gets a WhatsApp button beside it, and
// every one of the three CTAs (booking x2, WhatsApp x2, header phone)
// fires its own cta_click. Asserted against the source, like
// booking-heard-from-question.test.mjs — a stable markup/wiring contract
// that a browser check then proves actually renders and wraps cleanly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TUTOR_PHONE, TUTOR_PHONE_DISPLAY } from '../../frontend/lib/shared/contact.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const landing = readFileSync(join(ROOT, 'frontend/app/page.tsx'), 'utf8');
// The landing page's CTAs, menu and header phone link.
const controls = readFileSync(join(ROOT, 'frontend/app/_public/landing-controls.tsx'), 'utf8');
const booking = readFileSync(join(ROOT, 'frontend/app/booking/booking-flow.tsx'), 'utf8');

test('src/lib/contact.ts exports the international and local-display phone forms', () => {
  assert.equal(TUTOR_PHONE, '972546969891');
  assert.equal(TUTOR_PHONE_DISPLAY, '0546969891');
});

test('no landing /booking button carries the old "הזמנת שיעור" label', () => {
  // The regression this guards: the old copy must not survive anywhere on
  // the page (it was "הזמנת שיעור" on both the pricing and sticky CTAs).
  assert.doesNotMatch(controls, /href="\/booking"[^>]*>[\s\S]{0,120}?הזמנת שיעור<\/a>/,
    'a /booking button still carries the old label');
});

test('no prose quotes a button label that no longer exists on this page', () => {
  // The FAQ answer that quoted the /booking label became «איך זה עובד?»'s
  // first step (Todoist 6hfrX4W5mfXVmG5H), which names no button.
  assert.doesNotMatch(landing, /כפתור\s*"הזמנת שיעור"/,
    'prose quotes the old button label, which no longer appears on this page');
});

test('the landing WhatsApp and header phone links do not re-duplicate the phone digits', () => {
  assert.doesNotMatch(controls, /972546969891/, 'the phone digits must come from contact.ts');
});

test('the booking page reuses TUTOR_PHONE from contact.ts instead of its own literal', () => {
  assert.doesNotMatch(booking, /const TUTOR_PHONE = '972546969891'/,
    'booking must no longer declare its own TUTOR_PHONE literal');
});

test('landing CTA clicks are tracked by target', () => {
  assert.match(controls, /onClick=\{\(\) => track\("cta_click", \{ target: targetName \}\)\}/);
  assert.match(controls, /<TrackedLink targetName="booking" href="\/booking"/);
  assert.match(controls, /onClick=\{\(\) => track\("cta_click", \{ target: "whatsapp" \}\)\}/);
  assert.match(landing, /<BookingLink\b/, 'the landing page uses the tracked booking link');
});

test('the WhatsApp link is built from TUTOR_PHONE and opens safely in a new tab', () => {
  assert.match(controls, /`https:\/\/wa\.me\/\$\{TUTOR_PHONE\}\?text=\$\{encodeURIComponent\(whatsAppText\)\}`/);
  const button = readFileSync(join(ROOT, 'frontend/components/ui/whatsapp-button.tsx'), 'utf8');
  assert.match(button, /target="_blank"/);
  assert.match(button, /rel="noopener noreferrer"/);
});

test('a landing visit is recorded once per page load', () => {
  const body = controls.slice(controls.indexOf('export function LandingAnalytics('), controls.indexOf('export function TrackedLink('));
  assert.match(body, /if \(recorded\.current\) return;\s*recorded\.current = true;/);
  assert.match(body, /track\("landing_visit"\)/);
  assert.match(landing, /<LandingAnalytics \/>/);
});

test('the menu phone link tracks cta_click as phone', () => {
  assert.match(controls, /<TrackedLink href=\{`tel:\+\$\{TUTOR_PHONE\}`\} targetName="phone"/);
});
