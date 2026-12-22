import { normalizeEmail } from '../accounts.ts';
import type { Level, MasterTree } from '../../tree/master.ts';
import { bookingTopics } from '../../tree/topics.ts';
import { planFor } from '../../shared/plans.ts';
import { isIsraeliPhone } from '../../shared/contact.ts';
import { isLessonMode } from '../../shared/lesson-mode.ts';

/** Set by the owner, 2026-12-19: no 3-file cap. Up to 20 files of 25 MB each, 100 MB per booking in all. */
export const BOOKING_UPLOAD = { maxFiles: 20, maxBytes: 25 * 1024 * 1024, maxTotalBytes: 100 * 1024 * 1024 } as const;

export type FieldError = 'required' | 'too-long' | 'email' | 'phone' | 'grade' | 'levels' | 'topic' | 'minutes' | 'start' | 'mode' | 'student';

export interface BookingRequest {
  firstName: string; lastName: string; grade: number; levels: Level[]; topicKey: string | null; topicOther: string | null;
  note: string; minutes: 45 | 90 | 135; start: string; end: string; mode: 'online' | 'in_person';
  email: string; phone: string; studentEmail: string | null; forStudent: number | 'new' | null;
  /** The tutor the family picked; null or absent leaves the choice to the site. */
  tutorId?: number | null;
}

export type ParsedBooking =
  | { ok: true; value: BookingRequest; files: File[] }
  | { ok: false; errors: Partial<Record<keyof BookingRequest | 'files', FieldError>> };

const GRADE_LETTERS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י', 'יא', 'יב'];

/** `ח`, or `יא · 5 יח״ל`, as the tutor reads it. */
export function gradeLabel(grade: number, levels: Level[]): string {
  const letter = GRADE_LETTERS[grade - 1] ?? String(grade);
  if (grade < 10 || levels.length === 0) return letter;
  return levels.length === 1 ? `${letter} · ${levels[0]} יח״ל` : `${letter} · רמה עוד לא ידועה`;
}

/** The topic's title from the master tree, or the family's own words. */
export function topicTitle(master: MasterTree, topicKey: string | null, topicOther: string | null): string {
  return (topicKey ? master.topics.find(t => t.key === topicKey)?.title : null) ?? topicOther ?? '';
}

/** Digits only, with a leading 0: +972-50-… and 050-… are the same number. */
const phoneDigits = (raw: string) => raw.replace(/[\s().-]/g, '').replace(/^\+9720?/, '0');

export function parseBookingForm(form: FormData, master: MasterTree): ParsedBooking {
  const errors: Partial<Record<keyof BookingRequest | 'files', FieldError>> = {};
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === 'string' ? v.trim() : '';
  };
  const name = (k: 'firstName' | 'lastName') => {
    const v = str(k).replace(/\s+/g, ' ');
    if (!v) errors[k] = 'required';
    else if (v.length > 60) errors[k] = 'too-long';
    return v;
  };
  const firstName = name('firstName'), lastName = name('lastName');

  const gradeRaw = str('grade');
  const grade = /^\d{1,2}$/.test(gradeRaw) ? Number(gradeRaw) : NaN;
  if (!gradeRaw) errors.grade = 'required';
  else if (!(grade >= 1 && grade <= 12)) errors.grade = 'grade';

  let levels: Level[] = [];
  if (grade >= 10 && grade <= 12) {
    const level = str('level');
    if (level === 'unsure') levels = [3, 4, 5];
    else if (level === '3' || level === '4' || level === '5') levels = [Number(level) as Level];
    else errors.levels = 'levels';
  }

  let topicKey: string | null = null, topicOther: string | null = null;
  const topic = str('topic');
  if (!topic) errors.topicKey = 'required';
  else if (topic === 'other') {
    const text = str('topicOther').replace(/\s+/g, ' ');
    if (!text) errors.topicOther = 'required';
    else if (text.length > 100) errors.topicOther = 'too-long';
    else topicOther = text;
  } else if (!errors.grade && !errors.levels) {
    const known = bookingTopics(master, { grade, levels }).some(g => g.topics.some(t => t.key === topic));
    if (known) topicKey = topic;
    else errors.topicKey = 'topic';
  }

  const note = str('note');
  if (note.length > 1000) errors.note = 'too-long';

  const minutesRaw = str('minutes');
  const plan = /^\d+$/.test(minutesRaw) ? planFor(Number(minutesRaw)) : null;
  if (!minutesRaw) errors.minutes = 'required';
  else if (!plan) errors.minutes = 'minutes';

  const startRaw = str('start');
  const startMs = Date.parse(startRaw);
  if (!startRaw) errors.start = 'required';
  else if (!Number.isFinite(startMs)) errors.start = 'start';

  const modeRaw = str('mode');
  if (!modeRaw) errors.mode = 'required';
  else if (!isLessonMode(modeRaw)) errors.mode = 'mode';

  const emailRaw = str('email');
  const email = normalizeEmail(emailRaw);
  if (!emailRaw) errors.email = 'required';
  else if (!email) errors.email = 'email';

  const phoneRaw = str('phone');
  if (!phoneRaw) errors.phone = 'required';
  else if (!isIsraeliPhone(phoneRaw)) errors.phone = 'phone';

  const studentEmailRaw = str('studentEmail');
  let studentEmail: string | null = null;
  if (studentEmailRaw) {
    studentEmail = normalizeEmail(studentEmailRaw);
    if (!studentEmail) errors.studentEmail = 'email';
    else if (studentEmail === email) studentEmail = null;
  }

  const forRaw = str('forStudent');
  let forStudent: number | 'new' | null = null;
  if (forRaw === 'new') forStudent = 'new';
  else if (/^[1-9]\d{0,9}$/.test(forRaw)) forStudent = Number(forRaw);
  else if (forRaw) errors.forStudent = 'student';

  const tutorRaw = str('tutor');
  const tutorId = /^[1-9]\d{0,9}$/.test(tutorRaw) ? Number(tutorRaw) : null;

  // A file input left empty still sends one nameless, empty part.
  const files = form.getAll('file').filter((f): f is File => typeof f !== 'string' && !(f.size === 0 && f.name === ''));
  if (files.length > BOOKING_UPLOAD.maxFiles) errors.files = 'too-long'; // a file too big or of the wrong type is skipped when booking

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    files,
    value: {
      firstName, lastName, grade, levels, topicKey, topicOther, note,
      minutes: plan!.minutes as 45 | 90 | 135,
      start: new Date(startMs).toISOString(),
      end: new Date(startMs + plan!.minutes * 60_000).toISOString(),
      mode: modeRaw as 'online' | 'in_person',
      email: email!, phone: phoneDigits(phoneRaw), studentEmail, forStudent, tutorId,
    },
  };
}
