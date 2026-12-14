# Calendar Availability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tutor in `calendar` mode is bookable only inside timed events titled with `זמין להוראה` in their own Google Calendar, instead of inside the "שעות הוראה" weekly template.

**Architecture:** The iCal reader (`calendar.ts`) additionally returns the tagged events as windows and never counts them as busy. `TutorDay` gains an optional `windows` list; when present it replaces the teaching-hours window in every rule that reads `windowOn` (`tutorSlots`, `offers`, `withinHours`). A failed read in `calendar` mode yields an empty list (closed). `pickTutor`'s outside-everyone's-day pass is withheld from calendar-mode tutors unless a tutor is booking by hand.

**Tech Stack:** TypeScript on Node ≥ 22.18 (tests are `.mjs` importing `.ts` directly, run with `node --test`), SvelteKit API, SQLite migrations, Next.js dashboard in `frontend/`.

**Spec:** `docs/superpowers/specs/2026-12-14-calendar-availability-design.md`

## Global Constraints

- Tag phrase: `זמין להוראה`, matched as a contained phrase, case-insensitive, ignoring surrounding whitespace, Hebrew niqqud and Unicode directional marks.
- The title decides: a tagged event is a window whether busy or free, and is never busy. Untagged free (`TRANSPARENT`) events stay ignored.
- Timed events only. All-day tagged events are ignored and counted for a warning. Saturday windows are ignored (the booking window skips Saturday for everyone). Touching or overlapping windows merge. A lesson must fit entirely inside a window and inside one Israel calendar day.
- Slots = merged windows − (calendar busy + 30 min) − (lessons held here + 15 min), every 30 minutes. Constants stay `BUFFER_MIN`, `LESSON_BREAK_MIN`, `SLOT_STEP_MIN`.
- `teachers.availability_source` is `'hours'` (default, every existing tutor) or `'calendar'`. Stored `teaching_hours` is never cleared by switching.
- Calendar mode fails closed: any failed address in a read means no windows for that tutor for that read. Hours mode keeps today's fail-open for busy events.
- Pass three of `pickTutor` (hour outside every candidate's day) applies to a calendar-mode tutor only for a booking a tutor makes by hand (`ctx.byTutor` in `/api/book`).
- Dashboard warning threshold: fewer than **4 hours** of free ranges in the next 7 days.
- Feed addresses stay secret: never logged, never returned. Event titles never leave the server.
- Hebrew UI/error copy follows the existing style of `src/routes/api/teachers/[id]/+server.ts`.

## Review Focus

Each line has its test in the named task.

1. A tagged event Google shows as **busy** is still a window and does not block (Task 2).
2. A tagged **all-day** event offers nothing and is counted as ignored (Task 2).
3. A **weekly** tagged event with one deleted occurrence offers nothing on that day (Task 2).
4. A lesson spanning **two touching windows** is offered (Task 3).
5. A family booking submitted while the tutor's **feed is unreadable**, or for an hour the tutor has since closed, gets 409 and no booking; a hand-made tutor booking outside windows still lands (Task 5).

---

## File Structure

- Create `src/lib/availability-tag.ts` — the phrase and `isAvailabilityTitle`. Shared by server and dashboard.
- Create `src/lib/server/availability-windows.ts` — pure window helpers: `mergeWindows`, `windowsOnDay`.
- Create `src/lib/server/tutor-day.ts` — the one place a tutor's row + calendar read + bookings become a `TutorDay`.
- Create `src/lib/server/migrations/087_availability_source.ts`; register in `migrations/list.ts`.
- Create `src/routes/api/teachers/[id]/availability-preview/+server.ts`.
- Modify `calendar.ts`, `tutor-slots.ts`, `tutor-assign.ts`, `booking-schedule.ts`, `tutor-settings.ts`, `entities.ts` (`TeacherRow`), `src/routes/api/availability/+server.ts`, `src/routes/api/teachers/[id]/+server.ts`, `src/routes/api/book/+server.ts`, `src/lib/tutor-dashboard-frontend.ts`, `frontend/app/app/dashboard/tutor-settings.tsx`, `PRODUCT.md` (Calendar bullet).
- Tests: `tests/unit/availability-tag.test.mjs` (new), `availability-windows.test.mjs` (new), `calendar-ics.test.mjs`, `tutor-slots.test.mjs`, `tutor-assign.test.mjs`, `tests/characterization/availability-calendar-mode.test.mjs` (new), `booking-schedule.test.mjs`.

Run one file with `node --test tests/unit/<file>.test.mjs`; everything with `npm test`; types with `npm run check` and `npm run check --prefix frontend`.

---

### Task 1: The tag and the window helpers

**Files:**
- Create: `src/lib/availability-tag.ts`, `src/lib/server/availability-windows.ts`
- Test: `tests/unit/availability-tag.test.mjs`, `tests/unit/availability-windows.test.mjs`

**Interfaces:**
- Produces: `AVAILABILITY_TAG: string` (`'זמין להוראה'`); `isAvailabilityTitle(title: string | undefined): boolean`; `mergeWindows(ws: BusyInterval[]): BusyInterval[]` (sorted, touching/overlapping merged, ISO strings); `windowsOnDay(windows: BusyInterval[], dayStartMs: number, dayEndMs: number): [number, number][]` (windows clipped to the day, ms, sorted).

- [ ] **Step 1: Write the failing tests.** `isAvailabilityTitle`: true for `'זמין להוראה'`, `'  זמין להוראה - ערב '`, `'ערב: זמין להוראה'`, the phrase with niqqud inserted and with U+200F around it; false for `'שיעור — דנה'`, `'זמין'`, `undefined`, `''`. `mergeWindows`: `[10:00–12:00, 12:00–14:00]` → one `10:00–14:00`; overlapping merge; a gap stays two; unsorted input sorted. `windowsOnDay`: a `22:00–02:00` window clipped to `22:00–24:00` on its first day and `00:00–02:00` on the next.
- [ ] **Step 2: Run them; expect FAIL** (modules not found).
- [ ] **Step 3: Implement the four functions above.** Normalise with NFC, strip U+0591–U+05C7 and U+200E/U+200F/U+202A–U+202E/U+2066–U+2069, lowercase, collapse whitespace, then `includes`.
- [ ] **Step 4: Run them; expect PASS.**
- [ ] **Step 5: Commit** `feat: availability tag and window helpers`.

### Task 2: The reader returns windows

**Files:**
- Modify: `src/lib/server/calendar.ts` (`busyFromIcs`, `fetchTutorBusy`, the `IcalEvent` type needs `summary?: string`)
- Test: `tests/unit/calendar-ics.test.mjs`

**Interfaces:**
- Consumes: `isAvailabilityTitle` (Task 1).
- Produces: `readIcs(icsText: string, timeMin: string, timeMax: string, except?: CalendarOccurrence): { busy: BusyInterval[]; windows: BusyInterval[]; allDayTagged: number }`. `busyFromIcs` keeps its signature and returns `readIcs(...).busy`. `fetchTutorBusy` now returns `{ busy; windows: BusyInterval[]; allDayTagged: number; failed: number; total: number }` (windows and counts summed over addresses; `mergeWindows` applied).

- [ ] **Step 1: Write the failing tests** in the style of the existing fixtures:
  - `a tagged event marked busy is a window and not busy` (no `TRANSP`, summary `זמין להוראה`): `readIcs(...).windows` has it, `.busy` is `[]`.
  - `a tagged event marked free is a window` (`TRANSP:TRANSPARENT`).
  - `an untagged free event is still ignored` (regression: neither busy nor window).
  - `a tagged all-day event is not a window and is counted` (`DTSTART;VALUE=DATE`): `windows: []`, `allDayTagged: 1`.
  - `a weekly tagged event with one deleted occurrence` (RRULE + EXDATE): windows exclude that day, include the others.
  - `a moved tagged occurrence uses its new time`; `a cancelled tagged event is not a window`.
  - `fetchTutorBusy` with `global.fetch` stubbed, two addresses, one failing: `failed: 1, total: 2`, and windows from the good address are still returned (the caller decides to close).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Route each parsed event: `skip` still drops cancelled/non-VEVENT; then if tagged → window (timed) or `allDayTagged++` (all-day), else the existing busy logic including the `TRANSPARENT` and all-day skips. Reuse `occurrencesInRange` and the recurrence-instance loop for windows so recurring behaviour is identical. `except` applies to busy only.
- [ ] **Step 4: Run `node --test tests/unit/calendar-ics.test.mjs`; expect PASS** including every pre-existing test.
- [ ] **Step 5: Commit** `feat: read tagged availability windows from a tutor's feed`.

### Task 3: Slot rules use windows

**Files:**
- Modify: `src/lib/server/tutor-slots.ts`
- Test: `tests/unit/tutor-slots.test.mjs`

**Interfaces:**
- Consumes: `mergeWindows`, `windowsOnDay` (Task 1).
- Produces: `TutorDay` gains `windows?: BusyInterval[] | null` (undefined/null = hours mode; an array, possibly empty, = calendar mode). `withinHours(t: Pick<TutorDay,'hours'|'windows'>, start, end): boolean` (already exported). New `freeRanges(days: Date[], t: TutorDay): { start: string; end: string }[]` — what remains of the windows (or hours) after the subtractions, not cut by lesson length. `pickTutor(candidates, start, end, dayOf, byTutor = false)`.

- [ ] **Step 1: Write the failing tests** (reuse the file's `day()` helper, add `windows`):
  - `windows replace the hours`: Monday window `10:00–12:00` Israel, `DEFAULT_HOURS` present but ignored → 45-min slots only 10:00–11:15.
  - `touching windows offer a lesson across the boundary`: `10:00–11:00` + `11:00–12:00`, 90 min → includes `10:00`, `10:30`.
  - `an empty windows list offers nothing`, while `windows: undefined` still offers the default hours.
  - `busy events and booked lessons carve a window with the 30/15-minute buffers`.
  - `offers()` and `withinHours()` agree with `tutorSlots` for every slot start in a window-mode day (loop assertion), and are false outside.
  - `freeRanges` equals the gaps the slots come from (a window with one busy event → two ranges).
  - `pickTutor`: calendar-mode tutor, hour outside its windows and outside every candidate's day, `byTutor=false` → `null`; `byTutor=true` → that tutor if free; an `hours`-mode tutor unchanged in both.
  - A DST-change day (`2027-03-26` → clocks forward in Israel) keeps a `10:00–12:00` window at 10:00 local.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Replace `windowOn(day, hours)` with a function returning the day's `[start, end][]` (hours mode: the single window as today; windows mode: `windowsOnDay` over the Israel day via `ilMinutesToUTC(day, 0)`/`(day, 1440)`). Extract the per-window gap computation from `tutorSlots` into one internal `gapsInWindow(winStart, winEnd, events)` used by `tutorSlots`, `freeRanges`; `offers`/`withinHours` pass when any window contains `[s, e)`. In `pickTutor`, pass three considers a candidate only if `byTutor || dayOf(t).windows == null`.
- [ ] **Step 4: Run `node --test tests/unit/tutor-slots.test.mjs`; expect PASS** with the old tests untouched.
- [ ] **Step 5: Commit** `feat: slot rules read availability windows`.

### Task 4: The per-tutor mode

**Files:**
- Create: `src/lib/server/migrations/087_availability_source.ts`
- Modify: `migrations/list.ts`, `src/lib/server/entities.ts` (`TeacherRow.availability_source: 'hours' | 'calendar'`), `src/lib/server/tutor-settings.ts`, `src/routes/api/teachers/[id]/+server.ts`, `src/lib/tutor-dashboard-frontend.ts`
- Test: `tests/unit/tutor-settings.test.mjs` (new) and the existing migration/storage-inventory tests

**Interfaces:**
- Produces: column `teachers.availability_source TEXT NOT NULL DEFAULT 'hours' CHECK (availability_source IN ('hours','calendar'))`, migration version 87; `TutorSettingsPatch.availabilitySource?: 'hours' | 'calendar'`; `parseAvailabilitySource(raw: unknown): 'hours' | 'calendar' | null`; `tutorCardView` and `TutorBookingSettings` gain `availabilitySource`.

- [ ] **Step 1: Write the failing tests.** `parseAvailabilitySource('calendar')`, `'hours'` valid; `'x'`, `undefined`, `3` → `null`. `updateTutorSettings(id, { availabilitySource: 'calendar' })` persists and leaves `teaching_hours` unchanged; omitting the key changes nothing. A fresh DB: every existing teacher row reads `'hours'`. `PATCH /api/teachers/:id` with `{ availabilitySource: 'nope' }` → 400, nothing written (follow the route's all-or-nothing rule).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement** the migration (register as `{ version: 87, name: '087_availability_source', sql: sql087 }`), the row type, `parseAvailabilitySource`, the patch field in `updateTutorSettings`, the route validation (Hebrew error in the style of its neighbours) and the card view. Run the whole migration and storage-inventory tests; update `storage-inventory.ts` if it lists columns.
- [ ] **Step 4: Run `npm test`; expect PASS.**
- [ ] **Step 5: Commit** `feat: per-tutor availability source`.

### Task 5: Wire the booking paths

**Files:**
- Create: `src/lib/server/tutor-day.ts`
- Modify: `tutor-assign.ts`, `booking-schedule.ts`, `src/routes/api/availability/+server.ts`, `src/routes/api/book/+server.ts`
- Test: `tests/unit/tutor-assign.test.mjs`, `tests/characterization/booking-schedule.test.mjs`, `tests/characterization/availability-calendar-mode.test.mjs` (new)

**Interfaces:**
- Consumes: `fetchTutorBusy`'s new shape (Task 2), `TutorDay.windows`, `pickTutor(..., byTutor)` (Task 3), `availability_source` (Task 4).
- Produces:
  - `interface TutorCalendar { busy: BusyInterval[]; windows: BusyInterval[] | null }` and `toTutorCalendar(t: TeacherRow, read: { busy; windows; failed: number }): TutorCalendar` — `windows` is `null` in hours mode, `[]` in calendar mode when `failed > 0`, else the merged windows.
  - `tutorDay(t: TeacherRow, cal: TutorCalendar | undefined, bookings: BusyInterval[]): TutorDay` — a calendar-mode tutor with `cal === undefined` is **closed** (`windows: []`); hours mode with `undefined` behaves as today (`calendar: []`).
  - `calendarBusyAround` returns `Map<number, TutorCalendar>`; `assignTutor(c, start, end, calendar: Map<number, TutorCalendar>, exceptBookingId?, byTutor = false)`; `assignBooking(candidates, start, end, calendar, studentId, byTutor = false)`.

- [ ] **Step 1: Write the failing tests.**
  - `tutor-assign`: adapt the existing maps with a helper `cal = busy => ({ busy, windows: null })`; add: a calendar-mode tutor with `windows: []` is never assigned to a family booking; assigned for `byTutor = true` when free.
  - `availability-calendar-mode` (characterization, with `fetch` stubbed to return an ICS as in `availability-per-tutor.test.mjs`): `GET /api/availability` for a calendar-mode tutor returns slots only inside the tagged windows; a failing feed returns `slots: []` with `calendarFailures: 1`; an hours-mode tutor in the same run still offers the default hours. `POST /api/book` for a family at an hour outside the windows → 409 and no booking row; the same request signed in as a tutor → booked.
  - `booking-schedule`: `moveAvailability` offers only in-window slots for a calendar-mode tutor.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Build every `TutorDay` through `tutorDay` (`assignTutor`'s `day`, `moveSchedule`, the availability route). `assignBooking`'s "inside" prefilter and its `clashes` check read from the `TutorCalendar`. `/api/book` passes `ctx.byTutor` into `assignBooking`; the preview, hold, confirm and move paths pass `false`.
- [ ] **Step 4: Run `npm test`; expect PASS.**
- [ ] **Step 5: Commit** `feat: availability windows drive booking, assignment and moves`.

### Task 6: Dashboard preview and mode switch

**Files:**
- Create: `src/routes/api/teachers/[id]/availability-preview/+server.ts`
- Modify: `frontend/app/app/dashboard/tutor-settings.tsx`
- Test: `tests/unit/availability-preview.test.mjs` (new)

**Interfaces:**
- Consumes: `freeRanges`, `fetchTutorBusy`, `toTutorCalendar`, `tutorDay`, `AVAILABILITY_TAG`.
- Produces: `GET /api/teachers/:id/availability-preview` (owner-only via `ownerDenied`, `Cache-Control: no-store`) → `{ ranges: { start: string; end: string }[]; totalMinutes: number; low: boolean; failedFeeds: number; allDayTagged: number; saturdayTagged: number }`; `low` is `totalMinutes < 240`. A pure `previewOf(...)` function holds the logic so it is testable without the route.

- [ ] **Step 1: Write the failing test** for `previewOf`: two free ranges totalling 3 h → `low: true`; 4 h → `low: false`; a window fully covered by a busy event counts 0; a failed feed → `ranges: []`, `failedFeeds: 1`; tagged Saturday windows counted in `saturdayTagged`, not in `ranges`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement** `previewOf` and the route over the next 7 days (`buildBookingWindow`). In `tutor-settings.tsx`: a two-option choice (שעות הוראה / היומן שלי) saved through `PATCH` with `availabilitySource`; in calendar mode hide the hours grid and show the phrase with a copy button and a one-line how-to, the preview per day, and the warnings (low hours, ignored all-day, ignored Saturday, unreadable feed) using the route above.
- [ ] **Step 4: Run `node --test tests/unit/availability-preview.test.mjs`, then `npm run check --prefix frontend`; expect PASS.**
- [ ] **Step 5: Commit** `feat: dashboard preview for calendar availability`.

### Task 7: Docs and the final pass

**Files:**
- Modify: `PRODUCT.md` (the **Calendar** bullet under "System in brief")

- [ ] **Step 1:** Add one sentence: a tutor may take their bookable hours from tagged events in their own calendar (`זמין להוראה`) instead of the weekly template; per tutor, opt-in; Lior pilots first.
- [ ] **Step 2:** Run `npm test`, `npm run check`, `npm run check --prefix frontend`; expect all green.
- [ ] **Step 3:** Commit `docs: calendar availability in PRODUCT.md`.

---

## Self-Review

- **Spec coverage:** marker and matching (T1); window rules, all-day, cancelled, recurring, moved (T2); merging, Saturday, fit-in-window, subtraction, buffers, DST (T1, T3); per-tutor mode and kept hours (T4); fail-closed single/multiple addresses (T2, T5); pass-three rule and `byTutor` plumbing (T3, T5); preview, warnings, 4 h threshold (T6); rollout is a dashboard choice (T4, T6); PRODUCT.md (T7). Left-for-later items are deliberately absent.
- **Type consistency:** `TutorCalendar`, `toTutorCalendar`, `tutorDay`, `byTutor` and `windows` are defined in Task 5/3 and used under those names in Task 6. `fetchTutorBusy`'s widened result is defined in Task 2 and consumed in Tasks 5 and 6.
- **Known cost:** Task 5 changes the `calendarBusyAround` return type, which touches five callers and the existing tests that build `Map`s; the `cal` helper keeps those edits mechanical.
