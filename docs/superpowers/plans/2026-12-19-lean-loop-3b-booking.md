# Lean loop plan 3b: Booking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A family books a lesson on the new `/book` page:
- with the spec's fields and a real slot from the tutor's calendar;
- the booking writes the calendar event and creates the charge;
- a first booking creates the student, their tree and their Drive folder;
- the family's files land in the lesson folder;
- a signed-out booking with an email already on an account waits until that email confirms it.

**Architecture:**
- **Ported code.** The slot engine, the iCal reader and the Calendar writer already work. They are copied from `src/lib/server/` into `frontend/lib/server/booking/` with their tests. Only import paths change.
- **New code.** The new database tables replace the old three-table overlap union. Times are stored as UTC ISO strings, so plain text comparison orders them.
- **Double booking.** A submit reads the calendars first, which is async. Then one synchronous `inTransaction` re-checks the database and writes the booking and its charge.
- **After the commit.** Drive files, the calendar event and the emails run in that order. Each can fail without undoing the booking.

**Tech Stack:** As plan 3a, plus `node-ical` (already used by the old backend).

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`, sections "The loop" step 1, "Booking", "Accounts and sign-in" (holds), "Drive → Layout/Rules" (inbox, lesson folders) and "Payments" (charges). Plan 3a's Drive modules: `frontend/lib/server/drive/*`.

## Global Constraints

**Carried from plans 2 and 3a**
- Type stripping, no `@/` alias in `frontend/lib/server/**`, no network in tests, `@example.com` only.
- Do not touch `src/**`, `templates/**` or the old app's `frontend/app/**`. New folder: `frontend/app/book`.
- The old `/booking` page keeps running until plan 7, which retires it and points the links at `/book`.
- Hebrew copy follows `frontend/VOICE.md`, and this plan's copy is exact. Prices come only from `src/lib/plans.ts` (`formatPrice`).
- Branch `feat/lean-tutoring-loop`. Commit by path. Do not push or merge.

**Imports from the old code**
- Server code may import these pure shared modules from `src/lib/`, which plan 7 keeps or moves: `plans.ts`, `contact.ts`, `lesson-mode.ts`, `teaching-hours.ts`, `availability-tag.ts`, `dates.ts` and `booking-files.ts`.
- It never imports `src/lib/server/**`: what it needs from there is ported.

**Dependency**
- Add `"node-ical": "^0.27.1"` to `frontend/package.json` (the root's version).

**Booking (spec, verbatim)**
- Fields: first name\*, last name\*, grade\*, subject\*, files, free text, lesson length (from `PLANS`: 45/90/135), a real slot, contact email\*, phone\*, online or in person\*, and an optional student's email.
- Grades י–יב add an exam-level question: 3/4/5 יח"ל, or "not sure", which means `[3,4,5]`.
- "Subject" is a choice from the master tree's topics for that grade, plus "other" (free text).
- "Slots come from the tutor's calendar as today … the booked event is written to the tutor's calendar. Returning families keep their tutor."
- "Signed-in returning families get the form prefilled."
- "A signed-out booking with an email already on an account is held until confirmed from that email … the confirmation asks 'which student' (existing ones, or a new student). A booking never merges or splits a student on a name guess."
- "Booking attachments wait in `inbox/booking-files/` until the booking is confirmed, then move to the lesson folder; unclaimed files are deleted when the hold expires."
- "Each booked lesson creates a **charge** at its plan's price." Amounts are in agorot.

**Values from today's code (keep)**

| Setting | Value |
|---|---|
| Booking window | `buildBookingWindow`: the next 7 days |
| Slot step | 30 min |
| Buffer after a calendar event | 30 min |
| Break after a booked lesson | 15 min |
| Time zone | `Asia/Jerusalem` |
| Hold lifetime | min(now + 24 h, lesson start) |
| Open holds per email | at most 5 |
| Files | at most 3, each at most 10 MB, of types `BOOKING_FILE_TYPES` (checked from the bytes) |
| Calendar event | built by the ported `bookingEvent`, colorId `'6'` |
| Online lesson | the tutor's fixed Meet room. In person: `OFFICE_ADDRESS` |

**Rate limits** (plan 2's `allow`):

| Action | Limit |
|---|---|
| Reading slots | 60 per minute per IP |
| Submitting a booking | 30 per hour per IP, and 10 per hour per contact email |
| Confirming a hold | 60 per hour per IP |

## Review Focus

1. **Two families submit the same slot at once.** Exactly one gets the lesson. The other is told the time was just taken and sees fresh slots.
   → Task 7 test `two submits for one slot book it once`.
2. **A submit for a time the tutor does not offer**: in the past, outside the 7 days, outside the hours, busy in the calendar, or a forged ISO string. It is refused, and nothing is written.
   → Task 7 test `a time the tutor does not offer is refused`.
3. **A signed-out booking that uses a known email.** It is held, never attached to a student by name. A held slot is not offered to anyone else. The confirmation link only shows the hold; the button confirms it.
   → Task 7 test `a known email signed out is held, not booked`, Task 4 test `a live hold blocks its slot until it expires`, and Task 8 test `opening the confirmation does not confirm`.
4. **The calendar write fails, or there is no service account.** The booking stays and is marked. The tutor's email subject says to add it to the calendar.
   → Task 7 test `a failed calendar write keeps the booking and flags it`.
5. **Drive is not connected, an upload fails, or a file is hostile** (a type checked from its bytes, too big, more than 3). The booking still goes through, the family is told which files did not arrive, and a refused file is never stored.
   → Task 7 tests `without Drive the booking goes through and says the files did not arrive` and `a disguised or oversized file is refused`.

---

### Task 1: Slot engine (ported)

**Files:**
- Create: `frontend/lib/server/booking/windows.ts`, a copy of `src/lib/server/availability-windows.ts`
- Create: `frontend/lib/server/booking/slots.ts`, a copy of `src/lib/server/tutor-slots.ts`
- Create: `frontend/lib/server/booking/tutor-day.ts`, adapted from `src/lib/server/tutor-day.ts`
- Test: `tests/unit/backend/booking/slots.test.mjs`, a copy of `tests/unit/tutor-slots.test.mjs`
- Test: `tests/unit/backend/booking/windows.test.mjs`, a copy of `tests/unit/availability-windows.test.mjs`
- Test: `tests/unit/backend/booking/tutor-day.test.mjs`

**Interfaces:**
- Produces: everything `tutor-slots.ts` and `availability-windows.ts` export, unchanged (`Slot`, `TutorDay`, `buildBookingWindow`, `tutorSlots`, `freeRanges`, `unionSlots`, `offers`, `clashes`, `withinHours`, `pickTutor`, `ilMinutesToUTC`, `mergeWindows`, `windowsOnDay`). Also:

```ts
// slots.ts also declares the type the old one imported from calendar.ts:
export type BusyInterval = { start: string; end: string };
// tutor-day.ts
export interface TutorCalendarSettings {
  availabilitySource: 'hours' | 'calendar'; teachingHours: TeachingHours; calendarId: string | null;
  busyIcs: string[]; meetUrl: string | null;
}
export interface TutorCalendar { busy: BusyInterval[]; windows: BusyInterval[] | null }
export function toTutorCalendar(t: TutorCalendarSettings, read: { busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number }): TutorCalendar;
export function tutorDay(t: TutorCalendarSettings, cal: TutorCalendar | undefined, bookings: BusyInterval[]): TutorDay;
```

- The logic of `tutor-day.ts` is unchanged. It reads `availabilitySource` and `teachingHours` from the settings object instead of a `teachers` row.

- [ ] **Step 1: Copy the two test files.** Change only their imports, to `frontend/lib/server/booking/{slots,windows}.ts`. `DEFAULT_HOURS` still comes from `src/lib/teaching-hours.ts`. Write `tutor-day.test.mjs`:
  - `a calendar-mode tutor whose feed failed is closed`: `toTutorCalendar({availabilitySource:'calendar', …}, {failed:1, windows:[w], …}).windows` deep-equals `[]`.
  - `in hours mode a tagged busy event still blocks`: `busy` includes `taggedBusy`, and `windows` is null.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/booking/`
  Expected: FAIL, the modules are missing.
- [ ] **Step 3: Copy the two modules.** Only their imports change: `../teaching-hours.ts` becomes the `src/lib` path, and `BusyInterval` is declared in `slots.ts`. Write `tutor-day.ts`.
- [ ] **Step 4: Run the tests**
  Run: the same command. Expected: PASS, with 27 + 6 + 2 tests.
- [ ] **Step 5: Commit** the five files with the message "Booking: port the slot engine".

### Task 2: iCal reader (ported)

**Files:**
- Create: `frontend/lib/server/booking/ical.ts`, a copy of `src/lib/server/calendar.ts`
- Modify: `frontend/package.json`, `frontend/package-lock.json` (`node-ical`)
- Test: `tests/unit/backend/booking/ical.test.mjs`, a copy of `tests/unit/calendar-ics.test.mjs`
- Test: `tests/unit/backend/booking/ical-guard.test.mjs`, a copy of `tests/unit/calendar-feed-guard.test.mjs`

**Interfaces:**
- Produces: `readIcs`, `busyFromIcs`, `isForbiddenAddress`, `assertPublicFeed`, `calendarNet`, `fetchTutorBusy`, `calendarSourceIssues`, `clearSourceIssues`, and the types `IcsRead`, `BusySource`, `CalendarOccurrence`, all unchanged. `BusyInterval` is imported from `slots.ts`.

- [ ] **Step 1: Copy the tests.** Their `await import(...)` paths point to `frontend/lib/server/booking/ical.ts`.
- [ ] **Step 2: Run them to see them fail.** Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/booking/ical*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Add the dependency and copy the module.** Run `npm --prefix frontend install node-ical@^0.27.1`, then check that `package.json` reads `"^0.27.1"`. Change only imports.
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, with 39 + 9 ported tests.
- [ ] **Step 5: Commit** the five files with the message "Booking: port the iCal reader".

### Task 3: Booking schema and tutor calendar settings

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 6)
- Create: `frontend/lib/server/booking/tutor-calendar.ts`
- Create: `scripts/backend/tutor-calendar.mjs`
- Test: `tests/unit/backend/booking/tutor-calendar.test.mjs`

**Interfaces:**
- Consumes: `TutorCalendarSettings` (Task 1). `parseTeachingHours`, `DEFAULT_HOURS` (`src/lib/teaching-hours.ts`). `meetUrl` (`src/lib/lesson-mode.ts`).
- Produces:

```ts
export function readTutorCalendar(db: DatabaseSync, tutorId: number): TutorCalendarSettings | null;
export function setTutorCalendar(db: DatabaseSync, tutorId: number, patch: Partial<{ availabilitySource: 'hours' | 'calendar'; teachingHours: unknown; calendarId: string | null; busyIcs: string[]; meetUrl: string | null }>): void;
// throws Error('bad <field>') on an invalid value; busyIcs: at most 10, each https and at most 2048 characters
export function bookableTutors(db: DatabaseSync): { id: number; name: string; email: string; settings: TutorCalendarSettings }[]; // active, calendarId set, at least one busy address; by id
```

- Migration 6 `booking`:

```sql
ALTER TABLE tutors ADD COLUMN calendar_id TEXT;
ALTER TABLE tutors ADD COLUMN busy_ics TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tutors ADD COLUMN teaching_hours TEXT;
ALTER TABLE tutors ADD COLUMN availability_source TEXT NOT NULL DEFAULT 'hours' CHECK (availability_source IN ('hours','calendar'));
ALTER TABLE tutors ADD COLUMN meet_url TEXT;
ALTER TABLE students ADD COLUMN phone TEXT;
CREATE TABLE bookings (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id),
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), start TEXT NOT NULL, "end" TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes IN (45,90,135)), mode TEXT NOT NULL CHECK (mode IN ('online','in_person')),
  topic_key TEXT, topic_other TEXT, note TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL, contact_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  calendar_id TEXT, calendar_event_id TEXT, calendar_failed_at TEXT, calendar_error TEXT, created_at TEXT NOT NULL,
  CHECK ("end" > start));
CREATE INDEX bookings_tutor_time ON bookings(tutor_id, start);
CREATE TABLE booking_holds (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), start TEXT NOT NULL, "end" TEXT NOT NULL, request TEXT NOT NULL,
  file_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','expired')),
  booking_id INTEGER REFERENCES bookings(id));
CREATE INDEX booking_holds_tutor_time ON booking_holds(tutor_id, start);
CREATE TABLE charges (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  student_id INTEGER NOT NULL REFERENCES students(id), amount_agorot INTEGER NOT NULL CHECK (amount_agorot > 0),
  status TEXT NOT NULL DEFAULT 'owed' CHECK (status IN ('owed','claimed','paid','cancelled')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
```

- `teaching_hours` NULL means `DEFAULT_HOURS`.
- `scripts/backend/tutor-calendar.mjs <email> [--source hours|calendar] [--calendar-id ID] [--busy-ics URL]... [--hours JSON] [--meet URL]`:
  - applies the patch;
  - prints `tutor <id>: source=<s> calendar=<set|none> busy addresses=<n> meet=<set|none> bookable=<yes|no>`;
  - never prints an address, since busy-calendar URLs are secrets;
  - is the only way to set these until plan 6's calendar settings page.

- [ ] **Step 1: Write the failing tests:**
  - `a tutor without settings uses the default hours and is not bookable`.
  - `a tutor with a calendar and a busy address is bookable`.
  - `busy addresses must be https`: `busyIcs:['http://x.example/a.ics']` throws `/bad busyIcs/`.
  - `a Meet room must be https`: it throws `/bad meetUrl/`.
  - `the script never prints a busy address`: run it with `--busy-ics https://cal.example/secret.ics`; stdout does not contain `secret`, and it shows `busy addresses=1`.
  - `holds and bookings refuse an end before the start`: an INSERT with `"end" <= start` throws `/CHECK/`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** migration 6, `tutor-calendar.ts` and the script.
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`. Expected: PASS.
- [ ] **Step 5: Commit** the four files with the message "Booking: schema and tutor calendar settings".

### Task 4: Booking store

**Files:**
- Create: `frontend/lib/server/booking/store.ts`
- Test: `tests/unit/backend/booking/store.test.mjs`

**Interfaces:**
- Consumes: `inTransaction` (plan 2). `planFor` (`src/lib/plans.ts`). `newToken`, `hashToken`, `TOKEN_PATTERN` (plan 2).
- Produces:

```ts
export interface NewBooking { studentId: number; tutorId: number; start: string; end: string; minutes: 45 | 90 | 135; mode: 'online' | 'in_person';
  topicKey: string | null; topicOther: string | null; note: string; phone: string; contactEmail: string }
export interface Booking extends NewBooking { id: number; status: 'booked' | 'cancelled'; calendarEventId: string | null; calendarFailedAt: string | null; createdAt: string }
export const HOLD_HOURS = 24, MAX_OPEN_HOLDS = 5;
export function busyFor(db: DatabaseSync, tutorId: number, fromIso: string, toIso: string, now: Date): { start: string; end: string }[]; // booked lessons + live holds overlapping the range
export function slotTaken(db: DatabaseSync, tutorId: number, start: string, end: string, now: Date, exceptHoldId?: number): boolean;
export function insertBooking(db: DatabaseSync, b: NewBooking, now: Date): { bookingId: number; chargeId: number }; // inside the caller's transaction: booking + charge
export function getBooking(db: DatabaseSync, id: number): Booking | null;
export interface Hold { id: number; email: string; tutorId: number; start: string; end: string; request: unknown; fileIds: number[]; expiresAt: string }
export function createHold(db: DatabaseSync, h: { email: string; tutorId: number; start: string; end: string; request: unknown; fileIds: number[] }, now: Date): { holdId: number; token: string } | 'too-many' | 'taken';
export function readHold(db: DatabaseSync, token: string, now: Date): Hold | null;  // pending and unexpired only
export function finishHold(db: DatabaseSync, holdId: number, bookingId: number): boolean; // pending → confirmed, once
export function expireHolds(db: DatabaseSync, now: Date): { holdId: number; fileIds: number[] }[]; // pending past expiry → expired
export function markCalendar(db: DatabaseSync, bookingId: number, r: { calendarId: string; eventId: string } | { error: string }, now: Date): void;
```

**Behavior:**
- **Overlap** is `start < otherEnd AND otherStart < end`. All values are `Date#toISOString()`, and inputs are normalized with `new Date(x).toISOString()`.
- **A live hold** is `status = 'pending' AND expires_at > now`.
- **`insertBooking`** sets the charge's `amount_agorot` to `planFor(minutes).shekels * 100`, with status `owed`.
- **`createHold`:**
  - runs in its own transaction;
  - refuses at more than 5 live holds for the email, and on an overlapping booking or hold;
  - sets `expires_at = min(now + 24h, start)`.

- [ ] **Step 1: Write the failing tests** (`seedStudent` from plan 2's helpers; a tutor):
  - `a booking takes its slot and creates its charge`:
    - `insertBooking` for 90 minutes;
    - `slotTaken` is true for an overlapping range and false for one that only touches the edge;
    - the charge has `amount_agorot` 21500 and status `owed`.
  - `a live hold blocks its slot until it expires`:
    - after `createHold`, `slotTaken` is true;
    - at `expiresAt + 1ms` it is false;
    - `expireHolds` returns the hold with its `fileIds`.
  - `a hold lasts 24 hours or until the lesson, whichever comes first`: a lesson 3 hours away gives `expiresAt` equal to its start; one 3 days away gives now + 24h.
  - `an email has at most 5 open holds`: the sixth gives `'too-many'`.
  - `a hold is confirmed once`:
    - `readHold(token)` returns it;
    - `finishHold` is true, then false;
    - `readHold` then gives null;
    - a malformed token gives null.
  - `a cancelled booking frees its slot`: after `UPDATE bookings SET status='cancelled'`, `slotTaken` is false.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement `store.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: bookings, holds and charges store".

### Task 5: Calendar event and booking emails

**Files:**
- Create: `frontend/lib/server/booking/calendar-write.ts`, a copy of `src/lib/server/lesson-calendar.ts`
- Create: `frontend/lib/server/booking/event.ts`, a copy of `src/lib/server/booking-event.ts`
- Create: `frontend/lib/server/booking/emails.ts`
- Test: `tests/unit/backend/booking/calendar-write.test.mjs`, a copy of `tests/unit/lesson-calendar.test.mjs`
- Test: `tests/unit/backend/booking/emails.test.mjs`

**Interfaces:**
- Consumes: `MailMessage` (plan 2's `mail.ts`); `lessonPlace`, `placeLine`, `MODE_LABEL` (`src/lib/lesson-mode.ts`); `planLabel` (`src/lib/plans.ts`); `lessonWhen` (`src/lib/dates.ts`).
- Produces:
  - **`calendar-write.ts`:** everything `lesson-calendar.ts` exports, unchanged (`serviceAccount`, `getAccessToken`, `insertLessonEvent`, `createLessonEvent`, `updateLessonEvent`, `cancelLessonEvent`, `CalendarInsertError`). It reads the same env (`GOOGLE_SERVICE_ACCOUNT_KEY_FILE`, else `GOOGLE_SERVICE_ACCOUNT_EMAIL` + `GOOGLE_SERVICE_ACCOUNT_KEY`).
  - **`event.ts`:** `EventBooking` and `bookingEvent(b, place)`, unchanged. The caller maps the fields: `subject` gets the topic title (or the other-topic text), `request` the note, and `level` the grade label (for example `יא · 5 יח״ל`).

  - **`emails.ts`:**

```ts
export interface LessonFacts { studentName: string; tutorName: string; start: string; minutes: number; place: LessonPlace; topic: string }
export function familyBookedEmail(to: string, f: LessonFacts, pageLink: string, filesMissing: number): MailMessage;
export function tutorBookedEmail(to: string, f: LessonFacts & { phone: string; contactEmail: string; note: string; grade: string; inCalendar: boolean; files: string[] }): MailMessage;
export function holdConfirmEmail(to: string, f: LessonFacts, confirmLink: string, expiresAt: string): MailMessage;
```

**Copy, exact.** `{when}` is `lessonWhen(start)` as `<date> בשעה <time>`. Every value in the HTML is escaped.

**`familyBookedEmail`**
- Subject: `השיעור נקבע: {when}`
- Text:
  ```
  שלום,

  קבענו שיעור ל{studentName} עם {tutorName}, {when}.
  {planLabel(minutes)} · {placeLine(place)}

  הדף האישי, עם סיכומי השיעורים והתרגול:
  {pageLink}

  מאה בקליק
  ```
- When `filesMissing > 0`, add before the sign-off: `{n} מהקבצים שצירפתם לא הגיעו אלינו. אפשר לשלוח אותם בוואטסאפ.`

**`tutorBookedEmail`**
- Subject: `שיעור חדש: {studentName}, {when}`. Add ` (להוסיף ליומן!)` when `inCalendar` is false.
- Text: one `label: value` line each for `תלמיד`, `כיתה`, `נושא`, `מתי`, `אורך`, `איפה`, `טלפון`, `מייל` and `בקשה`. `בקשה` shows `—` when empty.
- Then `קבצים:` and the file names, or `קבצים: אין`.

**`holdConfirmEmail`**
- Subject: `לאשר את השיעור ב־{date}?`
- Text:
  ```
  שלום,

  ביקשו לקבוע שיעור {when} עם המייל הזה, שכבר רשום אצלנו. כדי שנקבע אותו, אשרו כאן:
  {confirmLink}

  הקישור תקף עד {expiry in lessonWhen form}. אם לא ביקשתם את השיעור, אפשר להתעלם מהמייל והשעה תתפנה.

  מאה בקליק
  ```

- [ ] **Step 1: Copy the calendar test**, with its import pointing to `calendar-write.ts`. Write `emails.test.mjs`:
  - `the family email names the lesson and the page link`:
    - the subject starts with `השיעור נקבע: `;
    - the text includes the link and `שיעור כפול`;
    - with `filesMissing: 2` it includes `2 מהקבצים`.
  - `the tutor email flags a lesson missing from the calendar`: with `inCalendar:false`, the subject ends with `(להוסיף ליומן!)`.
  - `the hold email carries the confirmation link and its expiry`.
  - `every email escapes its values in HTML`: a note `<b>x</b>` shows as `&lt;b&gt;`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Copy `calendar-write.ts` and `event.ts`, and write `emails.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: calendar event and booking emails".

### Task 6: Available slots

**Files:**
- Create: `frontend/lib/server/booking/availability.ts`
- Test: `tests/unit/backend/booking/availability.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–4. `studentsForEmail`, `getStudent` (plan 2).
- Produces:

```ts
export type ReadCalendar = (t: { id: number; name: string; settings: TutorCalendarSettings }, timeMin: string, timeMax: string)
  => Promise<{ busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number }>;
export interface SlotDeps { db: DatabaseSync; readCalendar: ReadCalendar; now: () => Date }
export type Who = { studentId: number } | { email: string } | null;
export function candidateTutors(db: DatabaseSync, who: Who): number[];
export function availableSlots(deps: SlotDeps, minutes: 45 | 90 | 135, who: Who): Promise<Slot[]>;
export function tutorFor(deps: SlotDeps, candidates: number[], start: string, end: string): Promise<number | null>; // re-reads calendars; pickTutor over current busy
export const defaultReadCalendar: ReadCalendar; // fetchTutorBusy with the tutor's busy addresses
```

**Behavior:**
- **`candidateTutors`:**
  - `{studentId}` gives that student's tutor, if bookable.
  - `{email}` gives the tutors of that email's students, if bookable.
  - When that is empty, or `who` is null, it gives every bookable tutor. Order is by id.
- **`availableSlots`:**
  1. `buildBookingWindow(now)`.
  2. For each candidate: `readCalendar`, `toTutorCalendar`, then `busyFor` over the window, `tutorDay` and `tutorSlots`.
  3. Then `unionSlots`.
- **`tutorFor`** builds the same days for the candidates and calls `pickTutor(candidates, start, end, dayOf)`. It returns null when no candidate offers the exact slot.

- [ ] **Step 1: Write the failing tests.** Use a fake `readCalendar` and a fixed `now` of `2026-12-20T06:00:00.000Z`, a Sunday. Tutors use hours mode with the default hours.
  - `a family with a student sees only their tutor's times`: two bookable tutors, and the student's tutor has a calendar busy from 08:00 to 12:00. No slot starts before 12:30 Israel time on that day.
  - `a new family sees every bookable tutor's times`: the union covers a time when only the second tutor is free.
  - `a booked lesson and a live hold remove their time`.
  - `a tutor whose calendar could not be read in calendar mode offers nothing`.
  - `the tutor for a slot is the one who offers it`: `tutorFor` gives the free tutor, or null for a time nobody offers.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement `availability.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: available slots per family".

### Task 7: Submitting a booking

**Files:**
- Create: `frontend/lib/server/booking/request.ts`
- Create: `frontend/lib/server/booking/submit.ts`
- Create: `frontend/lib/server/booking/after.ts`
- Create: `frontend/lib/tree/topics.ts`
- Test: `tests/unit/backend/booking/request.test.mjs`
- Test: `tests/unit/backend/booking/submit.test.mjs`

**Interfaces:**
- Consumes: Tasks 3–6. Plan 3a's `storeFile`, `moveStoredFile`, `ensureFolders`, `studentFolders`, `lessonFolders`, `DriveApi`. Plan 2's `createStudent`, `addStudentEmail`, `setStudentGrade`, `studentsForEmail`, `issueSentLink`, `allow`, `Session`, `Mailer`. Ported `sniffBookingFile` and `safeFileName`: copy `src/lib/server/booking-files/sniff.ts` to `frontend/lib/server/booking/sniff.ts`, changing only imports.
- Produces:

```ts
// topics.ts (pure)
export function bookingTopics(master: MasterTree, scope: StudentScope): { strand: StrandKey; title: string; topics: { key: string; title: string; emoji: string }[] }[];
// topics with at least one skill inScope, grouped in STRANDS order, master order inside
// request.ts
export type FieldError = 'required' | 'too-long' | 'email' | 'phone' | 'grade' | 'levels' | 'topic' | 'minutes' | 'start' | 'mode' | 'student';
export interface BookingRequest {
  firstName: string; lastName: string; grade: number; levels: Level[]; topicKey: string | null; topicOther: string | null;
  note: string; minutes: 45 | 90 | 135; start: string; end: string; mode: 'online' | 'in_person';
  email: string; phone: string; studentEmail: string | null; forStudent: number | 'new' | null;
}
export function parseBookingForm(form: FormData, master: MasterTree): { ok: true; value: BookingRequest; files: File[] } | { ok: false; errors: Partial<Record<keyof BookingRequest | 'files', FieldError>> };
// submit.ts
export interface SubmitDeps extends SlotDeps { master: MasterTree; drive: DriveApi | null; mailer: Mailer | null;
  calendar: { insert: (calendarId: string, event: object) => Promise<string> } | null; siteUrl: string }
export type SubmitResult =
  | { kind: 'booked'; bookingId: number; studentId: number; filesMissing: number }
  | { kind: 'held'; emailed: boolean }
  | { kind: 'taken' }
  | { kind: 'refused'; code: 'not-offered' | 'too-many-holds' | 'too-many' | 'files' };
export function submitBooking(deps: SubmitDeps, req: BookingRequest, files: File[], session: Session | null, ip: string): Promise<SubmitResult>;
// after.ts
export function afterBooking(deps: SubmitDeps, bookingId: number, fileIds: number[]): Promise<{ filesMissing: number; inCalendar: boolean }>;
```

**Parsing (`parseBookingForm`):**
- Names are trimmed, 1–60 characters. Note at most 1000 characters. The `other` topic text is at most 100 characters.
- Email uses plan 2's `normalizeEmail`. Phone uses `isIsraeliPhone` (`src/lib/contact.ts`), stored as digits.
- `grade` is 1–12. For grades 10–12, `level` is one of `3`, `4`, `5` or `unsure`, which gives `[3,4,5]`.
- `topic` is a key from `bookingTopics` for that scope, or `other` with text.
- `minutes` must be in `PLANS`. `start` must parse; `end = start + minutes`.
- `mode` is `online` or `in_person`.
- `forStudent` is `new`, a numeric id, or absent.
- `files` are the `file` entries, at most 3, each 1 byte to 10 MB. A larger count or size gives `errors.files = 'too-long'`.

**Submitting (`submitBooking`), in order:**
1. Rate limits as in Global Constraints → `refused/too-many`. Then `expireHolds(db, now)`, trashing the expired holds' files (best effort).
2. **The files** are checked with `sniffBookingFile`. Any refused file → `refused/files`, before anything is written. Accepted files are stored in `inbox/booking-files` (kind `family-file`, `studentId` null) when `drive` is set, under `safeFileName`. A Drive failure leaves that file out; it counts as missing.
3. **Who:**
   - A family session whose email equals `req.email`:
     - `forStudent` must be one of `studentsForEmail(session.email)`, or `new`, else `refused/not-offered`;
     - candidates come from that student's tutor, or from the email's tutors for `new`.
   - Otherwise, if `req.email` is on any student → **hold** (step 5).
   - Otherwise it is a new family, and every bookable tutor is a candidate.
4. **Direct booking:**
   1. `tutorFor(candidates, start, end)`. Null → `refused/not-offered`, and the stored inbox files are trashed.
   2. One `inTransaction`:
      - re-check `slotTaken` → `taken`;
      - for `new`, `createStudent` with tutor = the chosen tutor, payer = `req.email` and the optional student email;
      - for an existing student, `setStudentGrade` if the grade or levels changed (*Ruling:* the family states the current grade), add the student email if it is new and there is room;
      - set `students.phone`;
      - `insertBooking`.
   3. Then `afterBooking` → `booked`.
5. **Hold:**
   1. `tutorFor` over the email's tutors, falling back to all bookable tutors.
   2. `createHold` with the request (without files) and the stored file ids. `'too-many'` → `refused/too-many-holds`; `'taken'` → `taken`.
   3. Email `holdConfirmEmail` with `${siteUrl}/book/confirm?t=<token>`. `emailed` is whether the send succeeded.
   4. → `held`.

**After the booking (`afterBooking`)** runs three steps; each failure is caught, logged without names or emails, and the booking stays.
1. **Drive:** when `drive` is set, `ensureFolders` for `studentFolders` + `lessonFolders` (the lesson date is the Israel date of `start`), then move each file to `…/family-files` with the student id.
2. **Calendar:**
   - with `calendar` and the tutor's `calendarId`, insert `bookingEvent` and call `markCalendar` with the id;
   - else, or on an error, call `markCalendar` with `{error}`;
   - `inCalendar` reflects which.
3. **Emails:**
   - `familyBookedEmail` to the contact email, with `pageLink = ${siteUrl}/signin/link?t=<issueSentLink(student, contact email)>`;
   - `tutorBookedEmail` to the tutor's email.
   - *Ruling:* the tutor's own address, not the old `BOOKING_EMAIL_TO` mailbox.

- [ ] **Step 1: Write the failing tests.** Fakes:
  - `readCalendar` returns nothing busy;
  - a `DriveApi` fake as in plan 3a, with `setUpRoot` already run;
  - a mailer pushing to `sent[]`;
  - a calendar fake that records events, or throws.

  `now` is `2026-12-20T06:00:00.000Z`. A valid slot comes from `availableSlots`.
  - In `request.test.mjs`:
    - `a complete form parses`;
    - `each missing required field is named`;
    - `grade 11 needs a level and "not sure" means all levels`;
    - `a topic outside the grade is refused`;
    - `more than 3 files or a file over 10 MB is refused`;
    - `bookingTopics lists only topics in scope, by strand`, using plan 2's tree fixture.
  - In `submit.test.mjs`:
    - `a new family is booked with a student, a tree, a charge and an event`:
      - result `booked`;
      - `getStudent` has the payer email;
      - a `student_trees` row exists;
      - the charge is 21500;
      - the calendar fake got one event with colorId `'6'`;
      - `sent` has the family and tutor emails;
      - the family email's link starts with `https://site.example/signin/link?t=`.
    - `two submits for one slot book it once`: two `submitBooking` calls started together for the same slot and tutor give one `booked` and one `taken`. `bookings` has one row.
    - `a time the tutor does not offer is refused`. Each of these gives `refused/not-offered`, and `bookings` stays empty:
      - a start in the past;
      - a start 8 days ahead;
      - a start at 23:00 Israel time;
      - a start that is not on the 30-minute grid;
      - a start inside a calendar-busy time.
    - `a known email signed out is held, not booked`:
      1. Submit as a new family with `parent@example.com`.
      2. Submit again signed out with the same email and another slot: result `held`, `bookings` has 1 row, a hold exists, and `sent` has the hold email with `/book/confirm?t=`.
    - `a signed-in family books for its own student directly`: a family session for that email with `forStudent` = its student gives `booked` for that student, not a new one.
    - `a failed calendar write keeps the booking and flags it`: with a throwing calendar, the booking exists, `calendar_failed_at` is set, and the tutor email subject ends with `(להוסיף ליומן!)`.
    - `without Drive the booking goes through and says the files did not arrive`: with `drive: null` and 2 files, the result is `booked` with `filesMissing: 2`, and the family email says `2 מהקבצים`.
    - `a disguised or oversized file is refused`: a `.pdf` whose bytes are text gives `refused/files`, and no booking, student or Drive upload exists.
    - `booked files end in the lesson folder`: with Drive, a JPEG's row has `folder_key` `students/s<id>/lessons/b<id>/family-files` and that `student_id`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Copy `sniff.ts`, then implement** `topics.ts`, `request.ts`, `submit.ts` and `after.ts`.
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: submit, holds and after-booking steps".

### Task 8: Confirming a held booking

**Files:**
- Create: `frontend/lib/server/booking/confirm.ts`
- Test: `tests/unit/backend/booking/confirm.test.mjs`

**Interfaces:**
- Consumes: Tasks 4, 6 and 7. Plan 2's `createSession`, `sessionCookie`, `studentsForEmail`.
- Produces:

```ts
export interface HoldView { when: string; minutes: number; topic: string; students: { id: number; name: string }[] }
export function viewHold(db: DatabaseSync, master: MasterTree, token: string, now: Date): HoldView | null; // reads only
export type ConfirmResult = { kind: 'booked'; bookingId: number; studentId: number; sessionToken: string } | { kind: 'expired' } | { kind: 'taken' } | { kind: 'bad-student' };
export function confirmHold(deps: SubmitDeps, token: string, choice: number | 'new', now: Date): Promise<ConfirmResult>;
```

**Behavior:**
- **`confirmHold`, inside one transaction:**
  1. `readHold` → `expired`.
  2. The choice must be `new` or one of the hold email's students → `bad-student`.
  3. `slotTaken(…, exceptHoldId)` → `taken`.
  4. Create or update the student as in Task 7. The tutor is the hold's tutor.
  5. `insertBooking`, then `finishHold`.
- **After the transaction:**
  - `afterBooking` with the hold's file ids;
  - a non-persistent family session for the hold's email and that student. Confirming from the email proves the inbox, as plan 2's link sessions do.
- **A second confirm** of the same token gives `expired`.

- [ ] **Step 1: Write the failing tests:**
  - `opening the confirmation does not confirm`: `viewHold` twice gives the view, lists the email's students, and writes no booking.
  - `confirming books once for the chosen student`:
    - `confirmHold(token, existingId)` gives `booked` for that student, and the hold's files move to its lesson folder;
    - a second call gives `expired`.
  - `confirming as a new student creates one`: `choice 'new'` creates a student with the hold's names and the email as payer.
  - `a student the email is not on is refused`: it gives `bad-student`.
  - `an expired hold cannot be confirmed`: at `expiresAt + 1ms` it gives `expired`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement `confirm.ts`.**
- [ ] **Step 4: Run** the backend suite. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Booking: confirm a held booking from its email".

### Task 9: The booking page and its routes

**Files:**
- Create: `frontend/lib/server/booking/handlers.ts`
- Create: `frontend/lib/server/booking/default-deps.ts`
- Modify: `frontend/proxy.ts` (exclude `book/submit$` from the matcher, so upload bodies stream)
- Create: `frontend/app/book/page.tsx`, `frontend/app/book/book-form.tsx` (client)
- Create: `frontend/app/book/slots/route.ts`, `frontend/app/book/submit/route.ts`
- Create: `frontend/app/book/confirm/page.tsx`, `frontend/app/book/confirm/submit/route.ts`
- Create: `frontend/app/book/done/page.tsx`
- Test: `tests/unit/backend/booking/handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 6–8; plan 3a's `connectedDriveApi`; plan 2's `currentSession`, `readSession`, `postGuard`, `seeOther`.
- Produces:

```ts
export function createBookingHandlers(deps: SubmitDeps): {
  slots(req: Request): Promise<Response>;       // GET  /book/slots?minutes=   → { slots: { start, end, dateLabel, timeLabel }[] }
  submit(req: Request): Promise<Response>;      // POST /book/submit multipart → { kind, … } JSON; 400 { errors }
  confirm(req: Request): Promise<Response>;     // POST /book/confirm/submit form t, student → 303 /book/done, Set-Cookie session
};
export function bookingHandlers(): ReturnType<typeof createBookingHandlers>; // default-deps.ts, memoized; calendar uses serviceAccount() + createLessonEvent
```

**Behavior:**
- **`submit`:**
  - refuses a `content-length` over `3 × 10 MB + 1 MB` with 413 before reading the body, and a missing length with 411;
  - is behind `postGuard`;
  - answers JSON with `Cache-Control: no-store`.

  | Outcome | Status |
  |---|---|
  | `taken` | 409 |
  | `refused` | 422 |
  | `too-many` | 429 |
  | everything else | 200 |

- **`slots`** uses the session to pick `who`.
- **`confirm`:**
  - is a POST behind `postGuard`;
  - `booked` → 303 to `/book/done` with the session cookie;
  - `expired` → `/book/confirm?t=<t>&error=expired`;
  - `taken` → `…&error=taken`;
  - `bad-student` → 403.
- **Page `/book`:** a server page. It passes `PLANS`, the topics per scope, and the prefill for a family session to `BookForm`. The prefill holds the email, the phone, and the session's students with their names and grade.
- **`BookForm`:**
  - one form whose sections are, in order: length, time, student, topic, place, contact, files, note;
  - slots load from `/book/slots?minutes=` when the length changes;
  - submit uses `fetch` with `FormData`;
  - the entered values stay on any error;
  - each field error is shown under its field.
- **`/book/confirm?t=`:**
  - It shows `viewHold`: the time, the length and the topic.
  - One radio per student, plus `תלמיד חדש`, and a POST form with the button.
  - With no view it shows the expired line. It never confirms on GET.
- **`/book/done`:** the success line and a link to `/student`.

**Copy, exact:**

| Where | Hebrew |
|---|---|
| page title | קביעת שיעור |
| length legend | אורך השיעור |
| length option | {plan.name} · {minutes} דק׳ · {formatPrice(shekels)} |
| time legend | מתי |
| slots loading | בודקים שעות פנויות… |
| no slots | אין כרגע שעות פנויות בשבוע הקרוב. כתבו לנו בוואטסאפ ונמצא זמן. |
| slots failed | לא הצלחנו לבדוק את השעות הפנויות. רעננו את הדף, או כתבו לנו בוואטסאפ. |
| student legend (signed in) | בשביל מי השיעור |
| new student option | תלמיד חדש |
| first / last name | שם פרטי / שם משפחה |
| grade | כיתה |
| level | רמת בגרות |
| level options | 3 יח״ל / 4 יח״ל / 5 יח״ל / עוד לא בטוחים |
| topic | במה נעבוד |
| topic other | נושא אחר |
| topic other text | איזה נושא? |
| place legend | איפה |
| place options | MODE_LABEL from `src/lib/lesson-mode.ts` |
| email | המייל שלכם |
| phone | טלפון לוואטסאפ |
| student email | המייל של התלמיד (לא חובה) |
| files | קבצים מהשיעורים או משיעורי הבית (לא חובה, עד 3) |
| note | מה תרצו שנעבור עליו? (לא חובה) |
| submit | קביעת השיעור |
| submitting | קובעים את השיעור… |
| booked | השיעור נקבע. שלחנו את הפרטים למייל. |
| held | שלחנו מייל לכתובת הזו, כי היא כבר רשומה אצלנו. אשרו את השיעור מהמייל, והשעה שמורה לכם עד אז. |
| taken | מישהו קבע את השעה הזו ממש עכשיו. בחרו שעה אחרת. |
| not-offered | השעה הזו כבר לא פנויה. בחרו שעה אחרת. |
| too-many-holds | יש כבר כמה שיעורים שמחכים לאישור במייל הזה. אשרו אותם מהמייל, או כתבו לנו בוואטסאפ. |
| too-many | שלחתם הרבה בקשות בזמן קצר. נסו שוב בעוד שעה, או כתבו לנו בוואטסאפ. |
| files refused | אחד הקבצים לא נשמר. אפשר לצרף PDF, תמונה (JPG, PNG, HEIC) או קובץ Word, עד 10 MB לקובץ. |
| field required | חסר כאן משהו. |
| field email | כתובת המייל חסרה משהו. בדקו שיש בה @, למשל name@gmail.com |
| field phone | מספר הטלפון לא נראה ישראלי. כתבו אותו כמו 0501234567. |
| confirm title | לאשר את השיעור? |
| confirm students legend | בשביל מי השיעור |
| confirm button | אישור השיעור |
| confirm expired | הבקשה הזו כבר לא בתוקף, והשעה התפנתה. אפשר לקבוע שיעור חדש. |
| confirm taken | השעה הזו כבר נתפסה. אפשר לקבוע שיעור בשעה אחרת. |
| done | השיעור נקבע. שלחנו את הפרטים למייל. |
| done link | לדף האישי |

- [ ] **Step 1: Write the failing tests:**
  - `the submit route refuses a body that is too big before reading it`: `content-length` 40 MB gives 413, and the fake submit was never called.
  - `a cross-site submit is refused`.
  - `results map to statuses`: one case each for `taken`, `refused`, `too-many` and `booked`.
  - `the confirm route signs in and goes to the done page`.
  - `the confirm page never confirms`: a source check that `frontend/app/book/confirm/page.tsx` does not match `/confirmHold|bookingHandlers/`.
  - `the routes only delegate`: each `frontend/app/book/**/route.ts` matches `/bookingHandlers\(\)\.\w+\(req\)/` and has at most 6 lines.
  - `the proxy leaves the upload stream alone`: the `config.matcher` string in `frontend/proxy.ts` contains `book/submit$`.
- [ ] **Step 2: Run them to see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the handlers, the default deps, the proxy change, the pages and `BookForm`. Use the components in `frontend/components/ui/` and the `AuthCard` look. Read `frontend/DESIGN.md` first.
- [ ] **Step 4: Run** `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`. Expected: PASS.
- [ ] **Step 5: Smoke test.** On a scratch database, use `scripts/backend/add-tutor.mjs` and `scripts/backend/tutor-calendar.mjs` to make a bookable tutor:
  - hours mode;
  - a fake calendar ID;
  - one `busy-ics` URL served by a throwaway local `node:http` server that returns an empty calendar, with `CALENDAR_ALLOW_PRIVATE_FEEDS=1`.

  Start the dev server with no Google and no Drive env. Then:
  - `/book` gives 200;
  - `/book/slots?minutes=90` returns at least one slot;
  - a `curl -F` submit to `/book/submit` with that slot gives 200 `{"kind":"booked"…}`;
  - the same submit again gives 409;
  - `bookings` and `charges` have one row each, and `calendar_failed_at` is set (no service account).

  Stop both servers.
- [ ] **Step 6: Commit** every file above with the message "Booking: the /book page, slots, submit and confirmation".

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
Expected: all pass, and the type check exits 0.

Run: `git grep -nE "from ['\"](\.\./)+src/lib/server" -- frontend/lib/server frontend/app/book; git grep -nE "booking_instant|bookings_v2|pending_bookings" -- frontend/lib/server`
Expected: no output.
