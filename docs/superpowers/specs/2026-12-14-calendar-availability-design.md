# A tutor's availability comes from their calendar

**Status:** draft for Lior's review, 2026-12-14. Nothing is built.
**Builds on:** `2026-10-17-per-tutor-booking-design.md` (per-tutor hours,
busy addresses, one lesson calendar each).
**Code read at:** `origin/main` `a10ba4cd`.

## Intent

Today a tutor's bookable hours come from a weekly template typed into the
dashboard ("שעות הוראה"), and the calendar only *subtracts* from it. That
template is brittle: it does not know about holidays, one-off days off or an
unusual week, and keeping it true means opening a settings page nobody
visits. The tutor already lives in Google Calendar. The goal is that the
calendar is the source of truth for *when the tutor can teach*, as well as
for when they are busy.

The mechanism: the tutor puts an event in their own calendar, named with a
fixed phrase, for every stretch in which they are open to take lessons. The
booking flow reads those events as availability windows.

## Goals

1. A tutor can open or close lesson time by creating, moving or deleting an
   event in Google Calendar, with no step on the website.
2. A weekly recurring event covers the normal week; a deleted or moved
   occurrence handles the exception.
3. A tutor on the new mode never has a slot offered that their calendar does
   not allow, including when their calendar cannot be read.
4. The tutor can see, on the dashboard, exactly what families will be
   offered, and is told when it is empty or nearly empty.
5. Nikol's prep time is not touched (PRODUCT.md north star 1): the new mode
   is opt-in per tutor, and a tutor who does not opt in keeps working exactly
   as today.

## Non-goals

- Reading the calendar through the Google API instead of the private iCal
  address. Possible later; see "Left for later".
- Google's own "appointment schedules" or "working hours" settings. Neither
  appears in an iCal feed.
- Different windows for online and in-person lessons.
- Changing the 7-day booking window. It stays as it is. (Its Saturday
  exclusion was lifted for calendar mode on 2026-12-15; see "Decided by Lior
  (2026-12-15)".)
- Removing "שעות הוראה". It remains as the default mode and as the way back.

## Anti-goals (a failure even if it technically works)

- A tutor who forgot to mark an event "free" blocks their own window.
- A typo or stray space in the title silently removes availability with no
  sign on the dashboard.
- A feed that cannot be read turns the tutor's week open (today's fail-open
  must not carry over to this mode).
- Another tutor's events, or a family-visible string, leaking: event titles
  never leave the server; only the existing counts and warnings do.

## How it works

### The marker

A fixed Hebrew phrase, **`זמין להוראה`**, defined once in a shared module the
server and the dashboard both import (as `teaching-hours.ts` is shared
today), so the settings page can show the exact text and a copy button.

An event is an availability window when its title **contains** the phrase.
Matching is case-insensitive, ignores surrounding whitespace, and ignores
Hebrew niqqud and Unicode directional marks, so `זמין להוראה - ערב` and
`  זמין להוראה ` both count. The extra words are for the tutor's own eyes and
carry no meaning.
A negation word (`לא`, `אינו`, `אינה`, `אין`) directly before the phrase makes
the event not a window (`לא זמין להוראה`); a negation anywhere else, as in
`זמין להוראה (לא בקיץ)`, changes nothing.

**The title decides, not the busy/free setting.** A tagged event is a window
whether Google shows it as busy or free. Free is nicer for the tutor, since
it does not make their calendar look booked to other people, but a tutor who
forgets it must not lose the window. Today `calendar.ts` skips every event
marked free (`TRANSPARENT`); that stays true for *untagged* events, and a
tagged event is never counted as busy. That rule applies in `calendar` mode
only; `hours` mode is unchanged, so there an opaque tagged event still blocks
time, as every opaque event did before this feature, and a `TRANSPARENT` one
does not.

### Which events count

- Timed events only. An **all-day** tagged event is ignored (a day with no
  stated hours is ambiguous) and shown as a warning on the dashboard.
- Cancelled events and cancelled occurrences of a recurring event do not
  count; moved occurrences use their new time. `calendar.ts` already does
  all of this for busy events; windows reuse it.
- Several tagged events on one day are fine. **Overlapping or touching
  windows are merged into one**, so a lesson may span two back-to-back
  windows.
- Saturday windows count like any other day's (decided 2026-12-15; this
  originally said Saturday windows were ignored). Weekly hours have no
  Saturday, so an `hours`-mode tutor is still never offered it.

### How slots are built

Per tutor in the new mode, for each bookable day:

```
slots = merged tagged windows
        − (calendar busy events + 30 min after each)
        − (lessons held here + 15 min after each)
```

then slots every 30 minutes where the lesson fits, ending no later than the
window's end. This is today's rule with "the day's teaching-hours window"
replaced by "the day's list of windows". Everything else (buffers, step,
union across tutors, no tutor shown to the family) is unchanged.

The same windows must answer every question that teaching hours answer today,
so the offered list, the submit-time check and the move-a-lesson list can
never disagree. In the code that is `windowOn` in `tutor-slots.ts` (used by
`tutorSlots`, `offers` and `withinHours`) and its callers: `/api/availability`,
`tutor-assign.ts`, `booking-schedule.ts` (`assignBooking`, `moveSchedule`) and
`tutorCardView`.

### A per-tutor mode

A new column on `teachers`, `availability_source`, with values `hours`
(default, today's behaviour) and `calendar`. A migration adds it; every
existing tutor stays on `hours`. The dashboard settings gets a choice between
the two, and in `calendar` mode hides the hours grid but keeps the stored
hours untouched, so switching back restores them.

### When the calendar cannot be read

In `calendar` mode a feed that fails means **no windows for that tutor**:
they offer nothing and cannot be assigned. The existing per-feed warning on
the dashboard (`calendarSourceIssues`) already names the tutor and feed. This
is the opposite of today's busy-event behaviour, deliberately: with busy
events a failure over-offers; with windows it can only under-offer.

A tutor in `calendar` mode with a working feed and no tagged events in the
next 7 days also offers nothing. That is correct, and is what the empty-week
warning below is for.

### Lesson ordering and the tutor-made booking exception

`pickTutor`'s three passes today are: offered by hours/windows and buffers;
else inside the day and free; else, only when the hour is outside *every*
candidate's day, any tutor who is free. The third pass exists so a lesson a
tutor books by hand for a family, outside their hours or on a Saturday, still
lands when nothing clashes.

For a tutor in `calendar` mode, **the third pass applies only to bookings a
tutor makes by hand (`locals.tutor`, `ctx.byTutor` in `/api/book`), never to
a family's own booking.** A family can only be given an hour inside a window
that is currently readable; a stale page that submits an hour the tutor has
since closed, or a request that arrives while the feed is unreadable, gets
the ordinary "slot no longer free" answer (409), when no candidate tutor is
free for it (an `hours`-mode co-candidate may still take it; see "Decided by Lior
(2026-12-14)" below). This closes the gap where
fail-closed offering would still be undone by fail-open assigning.

Builder note: the family-versus-tutor distinction does not reach
`assignTutor`/`pickTutor` today and has to be passed in. The count of failed
feeds that `calendarBusyAround` currently discards (`failed` from
`fetchTutorBusy`) also has to reach the synchronous assignment step, so a
tutor whose feed failed is treated as having no windows there too.
Tutors in `hours` mode are unaffected: the third pass keeps working as today.

### More than one iCal address

A tutor can have several private addresses (`busyAddresses`). In `calendar`
mode, tagged events count **from any of them**, and the busy events from all
of them subtract as today. If **any** address fails to read, the tutor is
treated as having no windows for that read: partial reads can look like a
legitimately empty day, and a closed day is the safe wrong answer. The
existing per-address warning ("the second calendar of Lior") already says
which one failed.

### The dashboard

For a tutor in `calendar` mode, their settings card shows:

- the phrase to put in the event title, with a copy button and a one-line
  how-to ("create a repeating event, name it so, repeat weekly");
- **what families will see**: for the next 7 days, day by day, the free
  ranges left after the windows lose busy events and lessons already booked
  here (with their buffers). It is shown as ranges, not as slots, so it does
  not depend on a lesson length; a lesson must fit entirely inside a range,
  as today. It comes from the same subtraction the booking page uses, not
  from a second implementation, so the two cannot drift;
- warnings: fewer than **4 hours** of those free ranges in the next 7 days
  (my call), tagged all-day events that were ignored, and an unreadable
  feed. The 4 hours counts what is actually left to offer, so a window fully
  covered by busy events counts as nothing.

### Rollout

1. Ship the mode off for everyone.
2. Pilot with one tutor chosen by Lior (open question below), flip them to
   `calendar` after they have created their events and the preview looks
   right.
3. Nikol switches only if and when she wants to. The stored hours remain, so
   switching back is one click.

## Constraints

- The private iCal address stays a secret: never logged, never returned (as
  today, `tutor-settings.ts`).
- The 5-minute feed cache stays. Google's own iCal publishing delay is on
  top of it and outside our control (`calendar.ts` comment). A window a
  tutor just deleted can stay on offer until the feed catches up. The
  booking write path (the database) still prevents two families getting the
  same hour, but it does *not* protect against an hour the tutor has just
  closed. This is the main residual risk; see "Left for later".
- Tutor settings screens are Next.js (`frontend/app/app/dashboard/
  tutor-settings.tsx`) over the SvelteKit API (`PATCH /api/teachers/[id]`).
  The change spans both.

## Tests the builder should expect to write

In the style of `tests/unit/tutor-slots.test.mjs`, `calendar-ics.test.mjs`
and `tests/characterization/availability-per-tutor.test.mjs`:

- window parsing: tagged vs untagged, tagged-and-busy vs tagged-and-free,
  title variants, all-day, cancelled, recurring with an excluded and a moved
  occurrence, an event crossing midnight, DST days;
- merging of touching and overlapping windows;
- slots from windows minus busy and booked lessons, with the buffers;
- `offers`, `withinHours` and `pickTutor` agreeing with `tutorSlots`;
- fail-closed on a failed feed; a tutor in `hours` mode unchanged by a
  failed feed (regression);
- an untagged free event still not counted as busy (regression).

## Calls I made (Lior, please check these)

1. The phrase is `זמין להוראה`.
2. The title decides; busy/free is ignored for tagged events.
3. Failed feed in `calendar` mode offers nothing.
4. Empty-week warning threshold: under 4 hours in the next 7 days.
5. All-day tagged events are ignored with a warning. (Saturday ones are no longer ignored; see 2026-12-15.)
6. Touching windows are merged.
7. Switching is per tutor and the stored hours are kept.
8. Spec lives in the repo and is not committed yet.
9. Any one failed address closes the tutor for that read.
10. The dashboard preview shows free ranges after subtraction, not raw windows.
11. A lesson must fit entirely inside a window, as today.

## Decided by Lior (2026-12-14, "looks good")

1. A tutor can still book a lesson by hand for a family outside their own
   windows; a family's own booking can never land outside a window.
2. Lior pilots the `calendar` mode first; Nikol stays on `hours` until she
   chooses otherwise.

No open questions remain. Approved as written, including the calls above.

### Decided by Lior (2026-12-14)

1. A negation word directly before the tag (`לא זמין להוראה`) makes the event
   not a window (see "The tag"); a negation elsewhere in the title changes
   nothing.
2. The dashboard warns about near-miss titles: timed events that look like an
   attempt at the tag (one of its two words, or the tag negated) but are not
   a window, so a typo cannot silently remove availability. It is a warning
   only and never affects booking.
3. A family booking on an hour closed for a calendar-mode tutor is refused
   (409) only when **no candidate tutor** is free for it. An `hours`-mode
   co-candidate may still take it under the existing pass-three rule. The
   offered slots never include such hours, so this arises only from stale or
   crafted requests.
4. `hours`-mode tutors stay exactly as they are today (see "The title
   decides").

### Decided by Lior (2026-12-15)

Saturday is bookable for a tutor on `calendar` mode: a tagged window on a
Saturday is offered like any other day's, and the booking window now spans all
seven days. `hours`-mode tutors still have no Saturday, exactly as before.
This replaces the earlier rule that ignored Saturday windows.

### Builder's call (not yet confirmed by Lior)

A tutor moving an existing lesson outside their own windows is not supported
in this version. Moves are family-scoped; hand-booking is the only exception.

## Left for later

- Reading the tutor's calendar through the Google API using the robot, after a
  one-time share, so changes show up immediately instead of after the feed's
  delay and no secret address is stored. The robot's `calendar.events` scope
  probably already allows listing; not verified.
- A dedicated "availability" calendar per tutor (every event in it counts,
  no naming rule). Less brittle than a phrase; would sit beside the phrase
  rule if the phrase proves error-prone in practice.
- Re-checking, at confirmation time, that an hour is still inside a window
  the tutor has not since removed, if feed delay causes real double offers.
