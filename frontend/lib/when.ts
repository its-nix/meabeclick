// Dates as people read them, in Israel time: words for families, DD/MM/YYYY for tutors (VOICE.md, "Typography and RTL").
// Server emails keep their own formats.
import { formatDateTime, israelTime } from '../../src/lib/dates.ts';

const FAMILY_DAY = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long' });

/** 'יום חמישי, 15 באפריל'. */
export function familyDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : FAMILY_DAY.format(date);
}

/** 'יום חמישי, 15 באפריל בשעה 14:00'. */
export function familyWhen(iso: string): string {
  const day = familyDay(iso);
  return day ? `${day} בשעה ${israelTime(iso)}` : '';
}

/** '15/04/2027'. */
export function tutorDate(iso: string): string {
  const full = formatDateTime(iso);
  return full.includes(' ') ? full.slice(0, full.indexOf(' ')) : '';
}

/** '15/04/2027 בשעה 14:00'. */
export function tutorWhen(iso: string): string {
  const full = formatDateTime(iso);
  const at = full.indexOf(' ');
  return at < 0 ? '' : `${full.slice(0, at)} בשעה ${full.slice(at + 1)}`;
}
