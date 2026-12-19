/**
 * A tutor's booking settings, from the "מורים" card: lesson calendar,
 * private busy addresses, teaching hours and where bookable hours come
 * from (migrations 029 and 087, $server/tutor-settings.ts).
 *
 * The answer is the card's view of the tutor, with the addresses as a COUNT.
 * No response from this route, or any other, carries a busy_ics value.
 */
import { json } from '$server/runtime-responses.ts';
import { ownerDenied } from '$server/auth.ts';
import { readJson } from '$server/http.ts';
import { isValidEmailAddress } from '$server/email-address.ts';
import { getTeacher, normalizeEmail, teacherByEmail } from '$server/entities.ts';
import { assertPublicFeed, clearSourceIssues } from '$server/calendar.ts';
import { parseAvailabilitySource, parseBusyAddresses, tutorCardView, updateTutorSettings, type TutorSettingsPatch } from '$server/tutor-settings.ts';
import { parseTeachingHours } from '$lib/teaching-hours.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

/** A Google calendar id: `…@group.calendar.google.com`, or an account's address. */
const CALENDAR_ID = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PATCH: RequestHandler = async (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  const id = Number(event.params.id);
  const teacher = Number.isInteger(id) && id > 0 ? getTeacher(id) : null;
  if (!teacher) return json({ error: 'לא מצאנו את המורה ברשימה. רעננו את הדף.' }, { status: 404 });

  const parsed = await readJson(event.request);
  if (parsed instanceof Response) return parsed;
  const body = (parsed ?? {}) as Record<string, unknown>;

  /* Every field is checked before anything is written, so a refused
     request leaves the tutor exactly as they were. */
  const patch: TutorSettingsPatch = {};
  if (body.email !== undefined) {
    const email = normalizeEmail(body.email);
    if (body.email !== null && !isValidEmailAddress(body.email)) {
      return json({ error: 'צריך כתובת מייל תקינה' }, { status: 400 });
    }
    const existing = email ? teacherByEmail(email) : null;
    if (existing && existing.id !== teacher.id) {
      return json({ error: 'כתובת המייל הזו כבר משויכת לחשבון מורה אחר' }, { status: 409 });
    }
    patch.email = email;
  }
  if (body.calendarId !== undefined) {
    const value = body.calendarId === null ? '' : typeof body.calendarId === 'string' ? body.calendarId.trim() : null;
    if (value === null || (value && !CALENDAR_ID.test(value))) {
      return json({ error: 'מזהה יומן השיעורים לא תקין. מזהה תקין נראה כך: …@group.calendar.google.com' }, { status: 400 });
    }
    patch.calendarId = value || null;
  }
  if (body.busyIcs !== undefined) {
    const list = parseBusyAddresses(body.busyIcs);
    if (!list) return json({ error: 'כל כתובת יומן צריכה להתחיל ב־https://' }, { status: 400 });
    /* The same test every read makes (private and internal addresses are
       refused), run now so the tutor hears about a bad address when they
       save it, not as a calendar that quietly never loads. */
    for (const address of list) {
      try { await assertPublicFeed(address); } catch {
        return json({ error: 'אחת מכתובות היומן לא מתאימה: צריך כתובת https ציבורית של יומן.' }, { status: 400 });
      }
    }
    patch.busyIcs = list;
  }
  if (body.teachingHours !== undefined) {
    const hours = body.teachingHours === null ? null : parseTeachingHours(body.teachingHours);
    if (body.teachingHours !== null && !hours) {
      return json({ error: 'שעות ההוראה לא תקינות. בכל יום, ראשון עד שישי, שעת ההתחלה צריכה להיות לפני שעת הסיום.' }, { status: 400 });
    }
    patch.teachingHours = hours;
  }
  if (body.availabilitySource !== undefined) {
    const source = parseAvailabilitySource(body.availabilitySource);
    if (!source) return json({ error: 'מצב הזמינות לא תקין. אפשר לבחור שעות הוראה או היומן שלי.' }, { status: 400 });
    patch.availabilitySource = source;
  }

  const updated = updateTutorSettings(teacher.id, patch)!;
  // New addresses: warnings about the old ones no longer mean anything.
  if (patch.busyIcs !== undefined) clearSourceIssues(teacher.id);
  return json({ tutor: tutorCardView(updated) }, { headers: { 'Cache-Control': 'no-store' } });
};
