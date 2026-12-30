/**
 * The booking emails: the family's confirmation, the tutor's notice, and the
 * one that asks a known email to confirm a held booking. Copy is exact (plan
 * 3b, Task 5); every value in the HTML is escaped.
 */
import type { MailMessage } from '../mail.ts';
import { esc } from '../mail.ts';
import { lessonWhen } from '../../shared/dates.ts';
import { placeLine, type LessonPlace } from '../../shared/lesson-mode.ts';
import { planLabel } from '../../shared/plans.ts';

export interface LessonFacts { studentName: string; tutorName: string; start: string; minutes: number; place: LessonPlace; topic: string }

const TZ = 'Asia/Jerusalem';
/** `יום שני, 21 בדצמבר`: family copy reads dates as words (VOICE.md). */
export const dayInWords = (iso: string): string =>
  new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
const dayMonth = (iso: string): string =>
  new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'long' }).format(new Date(iso));

/** `יום שני, 21 בדצמבר בשעה 12:00`, in Israel. */
export const when = (iso: string): string => `${dayInWords(iso)} בשעה ${lessonWhen(iso).time}`;

export const SIGN_OFF = 'מאה בקליק';

/** Paragraphs of lines → right-to-left HTML; each line escaped, links made tappable. */
export function html(paragraphs: string[][], links: string[] = []): string {
  return paragraphs.map(lines => `<p dir="rtl">${lines.map(line =>
    links.includes(line) ? `<a href="${esc(line)}">${esc(line)}</a>` : esc(line)).join('<br>')}</p>`).join('\n');
}

/** The same paragraphs as plain text. */
export const text = (paragraphs: string[][]): string => paragraphs.map(p => p.join('\n')).join('\n\n');

export function familyBookedEmail(to: string, f: LessonFacts, pageLink: string, filesMissing: number): MailMessage {
  const subject = `השיעור נקבע: ${when(f.start)}`;
  const paragraphs = [
    ['שלום,'],
    [`קבענו שיעור ל${f.studentName} עם ${f.tutorName}, ${when(f.start)}.`, `${planLabel(f.minutes)} · ${placeLine(f.place)}`],
    ['הדף האישי, עם סיכומי השיעורים והתרגול:', pageLink],
    ...(filesMissing > 0 ? [[`${filesMissing} מהקבצים שצירפתם לא הגיעו אלינו. אפשר לשלוח אותם בוואטסאפ.`]] : []),
    [SIGN_OFF],
  ];
  return { to, subject, text: text(paragraphs), html: html(paragraphs, [pageLink]) };
}

export function tutorBookedEmail(
  to: string,
  f: LessonFacts & { phone: string; contactEmail: string; note: string; grade: string; inCalendar: boolean; files: string[]; missing?: string[] },
): MailMessage {
  const subject = `שיעור חדש: ${f.studentName}, ${when(f.start)}${f.inCalendar ? '' : ' (להוסיף ליומן!)'}`;
  const details = [
    `תלמיד: ${f.studentName}`,
    `כיתה: ${f.grade}`,
    ...(f.topic ? [`נושא: ${f.topic}`] : []),
    `מתי: ${when(f.start)}`,
    `אורך: ${planLabel(f.minutes)}`,
    `איפה: ${placeLine(f.place)}`,
    `טלפון: ${f.phone}`,
    `מייל: ${f.contactEmail}`,
    `בקשה: ${f.note.trim() || '—'}`,
  ];
  const files = f.files.length ? ['קבצים:', ...f.files] : ['קבצים: אין'];
  if (f.missing?.length) files.push(`קבצים שלא הגיעו: ${f.missing.join(', ')}`);
  const paragraphs = [[...details, ...files]];
  return { to, subject, text: text(paragraphs), html: html(paragraphs) };
}

export function holdConfirmEmail(to: string, f: LessonFacts, confirmLink: string, expiresAt: string): MailMessage {
  const subject = `לאשר את השיעור ב־${dayMonth(f.start)}?`;
  const paragraphs = [
    ['שלום,'],
    [`ביקשו לקבוע שיעור ${when(f.start)} עם המייל הזה, שכבר רשום אצלנו. כדי שנקבע אותו, אשרו כאן:`, confirmLink],
    [`הקישור תקף עד ${when(expiresAt)}. אם לא ביקשתם את השיעור, אפשר להתעלם מהמייל והשעה תתפנה.`],
    [SIGN_OFF],
  ];
  return { to, subject, text: text(paragraphs), html: html(paragraphs, [confirmLink]) };
}
