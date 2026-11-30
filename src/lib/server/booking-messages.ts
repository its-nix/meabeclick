/**
 * The messages a booking change sends: a cancellation, a move, and the one
 * list a family gets when it books a weekly series. Built apart from the
 * routes so they can be tested, and so whichever route wires them in only
 * has to hand over the facts and call sendBookingMessages.
 *
 * Dates are always Jerusalem time (whenLabel in email.ts), so a series that
 * crosses the clock change still reads the same hour each week.
 *
 * The tutor's address: teachers have none on file yet, so unless the caller
 * has one the tutor's copy goes to BOOKING_EMAIL_TO, exactly where the
 * booking confirmation's tutor copy goes.
 */
import { planLabel } from '../plans.ts';
import { type LessonPlace } from '../lesson-mode.ts';
import {
  esc, shell, rowsTable, placeText, placeBlock, whenLabel, sendMessage,
} from './email.ts';

export interface BookingMessage {
  audience: 'family' | 'tutor';
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** `id` is the stable teacher id; pass it so two tutors who share a name or a
 *  fallback mailbox are still told apart. */
export interface TutorRef { id?: number | null; name: string; email?: string | null }
export interface FamilyRef { email?: string | null }

/** One lesson as it stands, before or after a change. */
export interface LessonSnapshot {
  start: string; // ISO
  durationMin: number;
  subject: string;
  place?: LessonPlace | null;
  tutor: TutorRef;
}

const tutorAddress = (t: TutorRef): string =>
  t.email || process.env.BOOKING_EMAIL_TO || 'mea.beclick@gmail.com';

const FOOTER = 'מאה בקליק · שיעורים פרטיים';

/** Headline, the rows, and where the lesson is — the same message in the two
 *  shapes every email here has. */
function compose(
  audience: BookingMessage['audience'], to: string, subject: string,
  headline: string, intro: string, rows: [string, string][], place: LessonPlace | null | undefined,
  extra: string[] = [],
): BookingMessage {
  const text = [headline, intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), ...placeText(place), ...extra]
    .filter((l, i, all) => l !== '' || all[i - 1] !== '')
    .join('\n');
  const html = shell(`
    <h2 style="color:#2563EB;margin:0 0 4px">${esc(headline)}</h2>
    <p style="color:#64748B;margin:0 0 16px">${esc(FOOTER)}</p>
    <p style="margin:0 0 14px;line-height:1.7">${esc(intro)}</p>
    ${rowsTable(rows)}
    ${placeBlock(place)}
    ${extra.map(l => `<p style="margin-top:14px;color:#334155;line-height:1.7">${esc(l)}</p>`).join('')}`);
  return { audience, to, subject, text, html };
}

export function bookingCancelledEmails(a: {
  booking: Omit<LessonSnapshot, 'tutor'>;
  student: { name: string };
  tutor: TutorRef;
  family: FamilyRef;
}): BookingMessage[] {
  const { booking, student, tutor, family } = a;
  const rows: [string, string][] = [
    ['👤 תלמיד/ה', student.name],
    ['📅 היה אמור להתקיים', whenLabel(booking.start)],
    ['📖 מקצוע', booking.subject],
    ['🧑‍🏫 מורה', tutor.name],
  ];
  const subject = `❌ השיעור של ${student.name} בוטל — מאה בקליק`;
  const out: BookingMessage[] = [];
  if (family.email) {
    out.push(compose('family', family.email, subject, '❌ השיעור בוטל',
      `השיעור של ${student.name} בוטל.`, rows, null,
      ['לקביעת שיעור חדש אפשר לחזור לאתר בכל רגע.']));
  }
  out.push(compose('tutor', tutorAddress(tutor), `❌ שיעור בוטל — ${student.name} — ${booking.subject}`,
    '❌ שיעור בוטל', `השיעור של ${student.name} בוטל. השעה התפנתה ביומן.`, rows, null));
  return out;
}

const lessonRows = (student: string, l: LessonSnapshot): [string, string][] => [
  ['👤 תלמיד/ה', student],
  ['📅 מועד', whenLabel(l.start)],
  ['💳 שיעור', planLabel(l.durationMin)],
  ['📖 מקצוע', l.subject],
  ['🧑‍🏫 מורה', l.tutor.name],
];

export function bookingMovedEmails(a: {
  before: LessonSnapshot;
  after: LessonSnapshot;
  student: { name: string };
  family: FamilyRef;
}): BookingMessage[] {
  const { before, after, student, family } = a;
  const changedTutor = before.tutor.id != null && after.tutor.id != null
    ? before.tutor.id !== after.tutor.id
    : before.tutor.name !== after.tutor.name || tutorAddress(before.tutor) !== tutorAddress(after.tutor);
  const was = `היה: ${whenLabel(before.start)}`;
  const subject = `🔁 השיעור של ${student.name} הועבר — מאה בקליק`;
  const out: BookingMessage[] = [];

  if (family.email) {
    out.push(compose('family', family.email, subject, '🔁 השיעור הועבר',
      `השיעור של ${student.name} הועבר למועד חדש.`, lessonRows(student.name, after), after.place,
      [was, ...(changedTutor ? [`המורה בשיעור הזה: ${after.tutor.name} (במקום ${before.tutor.name}).`] : [])]));
  }

  if (changedTutor) {
    // The old tutor learns the hour is theirs again, and is not handed the new one.
    const oldTo = tutorAddress(before.tutor);
    const newTo = tutorAddress(after.tutor);
    if (oldTo !== newTo) {
      out.push(compose('tutor', oldTo, `🔁 שיעור הועבר ממך — ${student.name} — ${before.subject}`,
        '🔁 שיעור הועבר למורה אחר',
        `השיעור של ${student.name} הועבר ל${after.tutor.name}. השעה התפנתה ביומן.`,
        lessonRows(student.name, before), null));
    }
    out.push(compose('tutor', newTo, `🔁 שיעור הועבר אליך — ${student.name} — ${after.subject}`,
      '🔁 שיעור הועבר אליך', `השיעור של ${student.name} הועבר אליך.`,
      lessonRows(student.name, after), after.place,
      [was, `המורה הקודם: ${before.tutor.name}`]));
  } else {
    out.push(compose('tutor', tutorAddress(after.tutor), `🔁 שיעור הועבר — ${student.name} — ${after.subject}`,
      '🔁 שיעור הועבר', `השיעור של ${student.name} הועבר למועד חדש.`,
      lessonRows(student.name, after), after.place, [was]));
  }
  return out;
}

/** One message to the family listing every weekly lesson, or null when the
 *  family left no address. */
export function seriesBookedEmail(a: {
  student: { name: string };
  family: FamilyRef;
  tutor: TutorRef;
  subject: string;
  durationMin: number;
  place?: LessonPlace | null;
  occurrences: { start: string }[];
}): BookingMessage | null {
  const { student, family, tutor, subject, durationMin, place, occurrences } = a;
  if (!family.email) return null;
  const rows: [string, string][] = [
    ['👤 תלמיד/ה', student.name],
    ['📖 מקצוע', subject],
    ['💳 שיעור', planLabel(durationMin)],
    ['🧑‍🏫 מורה', tutor.name],
  ];
  const n = occurrences.length;
  const list = occurrences.map((o, i) => `${i + 1}. ${whenLabel(o.start)}`);
  const text = [
    `✅ נקבעו ${n} שיעורים שבועיים`,
    `השיעורים של ${student.name} נקבעו, אחד בכל שבוע באותה שעה.`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...placeText(place),
    '',
    'המועדים:',
    ...list,
  ].join('\n');
  const html = shell(`
    <h2 style="color:#2563EB;margin:0 0 4px">✅ נקבעו ${n} שיעורים שבועיים</h2>
    <p style="color:#64748B;margin:0 0 16px">${esc(FOOTER)}</p>
    <p style="margin:0 0 14px;line-height:1.7">השיעורים של ${esc(student.name)} נקבעו, אחד בכל שבוע באותה שעה.</p>
    ${rowsTable(rows)}
    ${placeBlock(place)}
    <p style="margin:16px 0 6px;font-weight:800">המועדים:</p>
    <ol style="margin:0;padding-inline-start:22px;line-height:1.9">${occurrences.map(o => `<li>${esc(whenLabel(o.start))}</li>`).join('')}</ol>`);
  return {
    audience: 'family', to: family.email, text, html,
    subject: `✅ ${n} שיעורים שבועיים נקבעו ל${student.name} — מאה בקליק`,
  };
}

/** Sends each message on its own: one failure is logged and counted, never
 *  thrown, and never stops the rest. A booking change has already happened
 *  by now and must not be undone by a mailbox. */
export async function sendBookingMessages(
  messages: BookingMessage[],
): Promise<{ sent: number; failed: number }> {
  const results = await Promise.all(messages.map(m =>
    sendMessage(m).catch(err => {
      // Only a code: SMTP errors can quote recipient addresses and server replies.
      const code = (err as { code?: unknown; responseCode?: unknown })?.responseCode
        ?? (err as { code?: unknown })?.code ?? 'error';
      console.error(`[booking-messages] ${m.audience} email failed: ${String(code)}`);
      return false;
    })));
  const sent = results.filter(Boolean).length;
  return { sent, failed: results.length - sent };
}
