/**
 * The Google Calendar event a booking writes, built apart from /api/book so
 * it can be tested without a service account (a +server.ts may export only
 * its handlers).
 *
 * The mode ends the title, so the tutor's week reads at a glance, and the
 * location holds the Meet room or the office address, which Calendar turns
 * into a link to tap.
 */
import { planLabel } from '../../shared/plans.ts';
import { MODE_LABEL, placeLine, type LessonPlace } from '../../shared/lesson-mode.ts';

const TZ = 'Asia/Jerusalem';

export interface EventBooking {
  name: string;
  subject: string;
  request: string;
  level: string;
  phone: string;
  email?: string | null;
  start: string;
  end: string;
  durationMin?: number;
}

export function bookingEvent(b: EventBooking, place: LessonPlace) {
  return {
    summary: ['שיעור', b.name, b.subject, place.mode && MODE_LABEL[place.mode]].filter(Boolean).join(' — '),
    ...(place.where ? { location: place.where } : {}),
    description: [
      `👤 שם: ${b.name}`,
      ...(b.subject ? [`📖 מקצוע: ${b.subject}`] : []),
      `📍 ${placeLine(place)}`,
      `❓ בקשה לשיעור: ${b.request || '—'}`,
      `🎓 כיתה/רמה: ${b.level}`,
      `📱 טלפון: ${b.phone}`,
      `✉️ מייל: ${b.email || '—'}`,
      `💳 ${planLabel(b.durationMin)}`,
    ].join('\n'),
    start: { dateTime: b.start, timeZone: TZ },
    end: { dateTime: b.end, timeZone: TZ },
    colorId: '6', // tangerine — visible at a glance
  };
}
