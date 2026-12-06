# Hebrew voice overhaul: verification

Evidence for the copy rewrite that follows `frontend/VOICE.md`. Part 1
(`copy/hebrew-voice-1-customers`) covers the public site, booking, sign-in,
family and student pages, emails and booking API messages. Part 2
(`copy/hebrew-voice-2-tutors`) covers the tutor pages. All data below is
synthetic test data.

## Representative changes

| Where | Before | After |
|---|---|---|
| Home page headline | כל תלמיד יכול להתקדם במתמטיקה | מתמטיקה, צעד אחרי צעד. |
| Home page subline | תכנית אישית ותרגול מותאם. בפורטל ההורים רואים מה נלמד, מה השתפר ומה הלאה. | מלמדים את מה שקשה ומתרגלים בין השיעורים. בדף האישי ההורים רואים מה נלמד ומה הלאה. |
| Booking, no free hours | אין שעות פנויות בשבוע הקרוב. | השבוע הקרוב כבר מלא. כתבו לנו בוואטסאפ ונמצא זמן אחר. |
| Booking, hours failed to load | לא הצלחנו לטעון את השעות כרגע. | לא הצלחנו לטעון את השעות הפנויות. נסו שוב, או תאמו איתנו בוואטסאפ. |
| Booking, slot gone | השעה הזו כבר נתפסה. בחרו מועד אחר. | השעה הזאת כבר לא פנויה. בחרו שעה אחרת. |
| Booking, submit button | אישור הזמנה · ₪215 | קביעת השיעור · ₪215 |
| Booking, email field | צריך מייל כדי לשלוח את הקישור לדף האישי | כתבו מייל. לשם נשלח את הקישור לדף האישי. |
| Booking, email hold | אם נדרש אישור במייל, המועד יאושר לאחר לחיצה על הקישור. | לפעמים נבקש לאשר את ההזמנה במייל. השעה שמורה לכם עד שתאשרו, לכל היותר יממה. |
| Expired invitation | (link) לקבלת קישור חדש | הקישור כבר לא תקף. כתבו לנו ונשלח לכם קישור חדש. + WhatsApp link |
| Retry buttons | ניסיון נוסף / נסו שוב | לנסות שוב |
| Student home | התרגול הבא שלך · משימה אחת מחכה לך | שיעורי הבית שלך · מטלה אחת מחכה לך |
| Parent payments empty | אין עדיין חיובים | אין עדיין חיובים. כל שיעור יופיע כאן. |

Facts fixed on the way: a typo in a tutor bio (נתונית → נתונים); copy that
offered a "request a new link" feature the sign-in page does not have; an
open-ended slot hold (the hold is a day at most, or until the lesson starts);
a lesson-summary email subject that promised homework when there was none; a
"slot taken" message that blamed another family when the cause can be a
tutor's calendar or the family's own earlier booking.

## Tests

Run locally on macOS (Node 26) against the exact tree of each part.

| Suite | Runtime | Result |
|---|---|---|
| `tests/**/*.test.mjs` | default | 2,429 of 2,463 pass; 13 fail identically on `main` here (boot checks, Google key rotation, host alerts, Codex quota: macOS environment) |
| `tests/characterization/*.test.mjs` | Next | 459 of 459 |
| Playwright QA (`playwright.qa.config.mjs`), phone and desktop | Next | 118 of 118 |
| `next-family`, `next-drive-connection`, `next-owner-finance`, `next-tutor` | Next | pass |
| `next-public` (390×844, 1280×800) | Next | pass |
| `google-onboarding` | Next and legacy | pass |
| `booking-journey`, `report-journey` | Next and legacy | pass |
| `tutor-workspace`, `apple-role-journeys`, `marketing-trends`, `test:pilot:browser` | legacy (as `deploy.yml` runs them) | pass |

Assertions that pin text now pin the new text exactly, per runtime where a
test runs on both. None were loosened.

## Browser checks

- Screenshots of 20 pages per audience (anonymous, parent, student, tutor) at
  390px and 1440px, checked for wrapping, RTL, button size and hierarchy.
- Home page hero measured at 320, 340, 360, 375, 390, 412, 430, 768, 1024 and
  1280px: no headline or subline line overlaps the six hero icons.
- Parent payments view fits a 390×700 phone without scrolling.
- `npm run check` (root and `frontend`) passes.

## Reviews

An independent reviewer read the screenshots and copy as an Israeli parent
and student. Fixed from that review: dead-end "new link" advice, the slot
hold, progress wording, the summary email subject, the family invitation
wording, the booking button, the parent header, homework nouns, the
reminder email and the FAQ office address. Left for the owner: the date
format in shared code (`15 אפריל 2027 (חמישי)`), and legacy Svelte copy,
which production no longer serves.
