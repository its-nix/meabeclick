/**
 * The one-time import of the old database (spec "Data migration and cutover"): tutors with their calendars,
 * students with their emails and trees, future lessons with their calendar events and charges, and every unpaid
 * past lesson as a history-only booking that carries its charge. One transaction: a problem that would lose a
 * student, a lesson or money blocks the run and nothing is written. The report holds only counts, numeric ids
 * and codes, never a name, an email, a phone or an address.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Level, MasterTree } from '../../tree/master.ts';
import { masterKeyFor } from '../../tree/legacy-keys.ts';
import { addStudentEmail, addTutor, createStudent, normalizeEmail } from '../accounts.ts';
import { inTransaction } from '../db.ts';
import { recordTreeEvents, type NewTreeEvent } from '../tree-store.ts';
import { insertBooking, markCalendar } from '../booking/store.ts';
import { setTutorCalendar, type TutorCalendarPatch } from '../booking/tutor-calendar.ts';
import { colorForOldStatus, currentOldStatuses, levelsFor, parseOldGrade, splitName, type OldStatusEvent } from './legacy.ts';

export type BlockingCode = 'tutor-no-email' | 'student-no-email' | 'student-no-grade' | 'student-name' | 'booking-minutes';
export type NoteCode = 'skill-unknown' | 'skill-hidden' | 'phone-missing' | 'mode-missing' | 'levels-guessed'
  | 'calendar-address' | 'second-email-dropped' | 'tutor-reassigned' | 'tutor-skipped';
export type StudentFix = { skip: true } | Partial<{ firstName: string; lastName: string; grade: number; levels: Level[]; email: string; tutorEmail: string }>;
/** Keys: old numeric ids as strings. */
/** A tutor fix may also set the role: production's old database made Nikol the owner, and Lior must be one too (Drive). */
export interface ImportFixes { tutors?: Record<string, { email?: string; role?: 'owner' | 'tutor' }>; students?: Record<string, StudentFix> }
export interface ImportReport {
  written: boolean;
  /** planPriceAgorot: charges a future lesson got at the plan price because the old database had no payment for it. */
  counts: { tutors: number; students: number; skippedStudents: number; secondEmails: number; treeEvents: number;
            futureBookings: number; pastChargedLessons: number; owedAgorot: number; claimedAgorot: number;
            paidFutureAgorot: number; skippedOwedAgorot: number; planPriceAgorot: number };
  /** Σ old payments with status 'owed'. */
  source: { owedAgorot: number };
  /** A student or teacher id, or a booking id for booking-minutes. */
  blocking: { code: BlockingCode; oldId: number }[];
  notes: Record<NoteCode, number>;
  idMap: { tutors: Record<string, number>; students: Record<string, number> };
}

const NOTE_CODES: NoteCode[] = ['skill-unknown', 'skill-hidden', 'phone-missing', 'mode-missing', 'levels-guessed',
  'calendar-address', 'second-email-dropped', 'tutor-reassigned', 'tutor-skipped'];
const KIND_MINUTES: Record<string, 45 | 90 | 135> = { single: 45, double: 90, triple: 135 };
const TZ = 'Asia/Jerusalem';

type Teacher = { id: number; name: string; email: string | null; active: number; role: string; calendar_id: string | null;
  busy_ics: string | null; teaching_hours: string | null; availability_source: string; meet_url: string | null };
type OldStudent = { id: number; name: string; account_id: number; email: string | null; phone: string | null;
  grade: string | null; bagrut_units: number | null };
type Enrollment = { id: number; student_id: number; level: string | null; teacher_id: number | null; has_plan: number };
type OldBooking = { id: number; student_id: number; start: string; end: string; duration: number | null; status: string;
  mode: string | null; teacher_id: number | null; calendar_event_id: string | null; event_calendar_id: string | null };
type Payment = { id: number; student_id: number; booking_id: number | null; date: string; kind: string; amount_agorot: number;
  status: string; claimed_at: string | null };

/** Thrown inside the transaction to roll it back with a finished report (dry run or blocking problems). */
class Rollback extends Error {
  report: ImportReport;
  constructor(report: ImportReport) {
    super('rollback');
    this.report = report;
  }
}

/** Minutes east of UTC in Israel at this instant. */
function israelOffsetMinutes(ms: number): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

/** hh:mm Israel time on a YYYY-MM-DD day, as an instant; summer time included. */
export function israelWallTime(day: string, hh: number, mm: number): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error('bad date');
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm);
  let t = wall - israelOffsetMinutes(wall) * 60_000;
  t = wall - israelOffsetMinutes(t) * 60_000;
  return new Date(t);
}

const isoOf = (raw: string, what: string): string => {
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) throw new Error(`bad time in ${what}`);
  return new Date(ms).toISOString();
};

function masterSkillKeys(master: MasterTree): Set<string> {
  const keys = new Set<string>();
  for (const t of master.topics) for (const s of t.skills) keys.add(s.key);
  return keys;
}

export function importOldDatabase(old: DatabaseSync, target: DatabaseSync, master: MasterTree,
  opts: { fixes: ImportFixes; now: Date; dryRun: boolean }): ImportReport {
  if (target.prepare('SELECT 1 FROM tutors LIMIT 1').get() || target.prepare('SELECT 1 FROM students LIMIT 1').get()) {
    throw new Error('target is not empty');
  }
  try {
    return inTransaction(target, () => {
      const report = run(old, target, master, opts);
      if (report.blocking.length || opts.dryRun) throw new Rollback(report);
      return report;
    });
  } catch (err) {
    if (err instanceof Rollback) return { ...err.report, written: false };
    throw err;
  }
}

function run(old: DatabaseSync, db: DatabaseSync, master: MasterTree, opts: { fixes: ImportFixes; now: Date; dryRun: boolean }): ImportReport {
  const at = opts.now.toISOString();
  const nowMs = opts.now.getTime();
  const fixes = opts.fixes ?? {};
  const report: ImportReport = {
    written: true,
    counts: { tutors: 0, students: 0, skippedStudents: 0, secondEmails: 0, treeEvents: 0, futureBookings: 0, pastChargedLessons: 0,
      owedAgorot: 0, claimedAgorot: 0, paidFutureAgorot: 0, skippedOwedAgorot: 0, planPriceAgorot: 0 },
    source: { owedAgorot: 0 },
    blocking: [],
    notes: Object.fromEntries(NOTE_CODES.map(c => [c, 0])) as Record<NoteCode, number>,
    idMap: { tutors: {}, students: {} },
  };
  const note = (c: NoteCode) => { report.notes[c] += 1; };
  const block = (code: BlockingCode, oldId: number) => { report.blocking.push({ code, oldId }); };

  const teachers = old.prepare(`SELECT id, name, email, active, role, calendar_id, busy_ics, teaching_hours, availability_source, meet_url
    FROM teachers ORDER BY id`).all() as Teacher[];
  const students = old.prepare(`SELECT s.id, s.name, s.account_id, a.email, a.phone, i.grade, i.bagrut_units
    FROM students_v2 s JOIN accounts a ON a.id = s.account_id LEFT JOIN learner_intake i ON i.student_id = s.id ORDER BY s.id`).all() as OldStudent[];
  const enrollments = old.prepare(`SELECT e.id, e.student_id, e.level, e.teacher_id,
      EXISTS (SELECT 1 FROM plans p WHERE p.enrollment_id = e.id) AS has_plan
    FROM enrollments e ORDER BY e.id`).all() as Enrollment[];
  const bookings = old.prepare(`SELECT id, student_id, start, "end", duration, status, mode, teacher_id, calendar_event_id, event_calendar_id
    FROM bookings_v2 ORDER BY id`).all() as OldBooking[];
  const payments = old.prepare(`SELECT id, student_id, booking_id, date, kind, amount_agorot, status, claimed_at FROM payments ORDER BY id`).all() as Payment[];
  const bookingById = new Map(bookings.map(b => [Number(b.id), b]));
  report.source.owedAgorot = payments.filter(p => p.status === 'owed').reduce((s, p) => s + Number(p.amount_agorot), 0);

  const studentFix = (id: number): StudentFix | undefined => fixes.students?.[String(id)];
  const skipped = (id: number) => { const f = studentFix(id); return !!f && 'skip' in f && f.skip === true; };
  const mathsEnrollment = (studentId: number): Enrollment | undefined => {
    const mine = enrollments.filter(e => Number(e.student_id) === studentId);
    return mine.find(e => Number(e.has_plan) === 1) ?? mine[0];
  };
  const isFuture = (b: OldBooking) => b.status === 'confirmed' && Date.parse(b.start) > nowMs;

  // 2. Tutors. An active teacher with no email blocks only when a student or a future lesson needs them.
  const needed = new Set<number>();
  for (const s of students) {
    if (skipped(Number(s.id))) continue;
    const e = mathsEnrollment(Number(s.id));
    if (e?.teacher_id != null) needed.add(Number(e.teacher_id));
  }
  for (const b of bookings) if (isFuture(b) && !skipped(Number(b.student_id)) && b.teacher_id != null) needed.add(Number(b.teacher_id));
  // The owner is always needed: students with no importable tutor fall back to them.
  for (const t of teachers) if (t.role === 'owner' && Number(t.active) === 1) needed.add(Number(t.id));

  const tutorIds = new Map<number, number>();
  const tutorCalendarId = new Map<number, string | null>();
  for (const t of teachers) {
    if (Number(t.active) !== 1) continue;
    const id = Number(t.id);
    const email = normalizeEmail(fixes.tutors?.[String(id)]?.email ?? t.email ?? '');
    if (!email) {
      if (needed.has(id)) block('tutor-no-email', id); else note('tutor-skipped');
      continue;
    }
    const fixedRole = fixes.tutors?.[String(id)]?.role;
    if (fixedRole !== undefined && fixedRole !== 'owner' && fixedRole !== 'tutor') throw new Error(`the fix for tutor ${id} has an unknown role`);
    const newId = addTutor(db, { email, name: t.name, role: fixedRole ?? (t.role === 'owner' ? 'owner' : 'tutor') }, at);
    tutorIds.set(id, newId);
    report.idMap.tutors[String(id)] = newId;
    report.counts.tutors += 1;
    const patches: TutorCalendarPatch[] = [];
    if (t.calendar_id) patches.push({ calendarId: t.calendar_id });
    patches.push({ availabilitySource: t.availability_source === 'calendar' ? 'calendar' : 'hours' });
    if (t.teaching_hours) {
      try { patches.push({ teachingHours: JSON.parse(t.teaching_hours) as unknown }); } catch { note('calendar-address'); }
    }
    const busy = (t.busy_ics ?? '').split('\n').map(l => l.trim()).filter(Boolean);
    if (busy.length) patches.push({ busyIcs: busy });
    if (t.meet_url) patches.push({ meetUrl: t.meet_url });
    for (const p of patches) {
      try { setTutorCalendar(db, newId, p); } catch { note('calendar-address'); }
    }
    tutorCalendarId.set(newId, (db.prepare('SELECT calendar_id FROM tutors WHERE id = ?').get(newId) as { calendar_id: string | null }).calendar_id);
  }
  const ownerId = (() => {
    const owner = teachers.find(t => t.role === 'owner' && tutorIds.has(Number(t.id)));
    return owner ? tutorIds.get(Number(owner.id))! : null;
  })();
  const tutorByEmail = (raw: string): number | null => {
    const email = normalizeEmail(raw);
    if (!email) return null;
    const r = db.prepare('SELECT id FROM tutors WHERE email = ?').get(email) as { id: number } | undefined;
    return r ? Number(r.id) : null;
  };

  // 3. Students.
  const studentIds = new Map<number, number>();
  const studentTutor = new Map<number, number>();
  const studentContact = new Map<number, { email: string; phone: string }>();
  const masterKeys = masterSkillKeys(master);
  const planTemplates = old.prepare('SELECT id, template_id FROM plans WHERE student_id = ? ORDER BY id');
  for (const s of students) {
    const oldId = Number(s.id);
    if (skipped(oldId)) {
      report.counts.skippedStudents += 1;
      report.counts.skippedOwedAgorot += payments.filter(p => p.status === 'owed' && Number(p.student_id) === oldId)
        .reduce((sum, p) => sum + Number(p.amount_agorot), 0);
      continue;
    }
    const fix = (studentFix(oldId) ?? {}) as Exclude<StudentFix, { skip: true }>;
    const split = splitName(s.name ?? '');
    const firstName = fix.firstName ?? split?.firstName, lastName = fix.lastName ?? split?.lastName;
    const templates = (planTemplates.all(oldId) as { id: number; template_id: string }[]).map(p => p.template_id);
    const grade = fix.grade ?? parseOldGrade(s.grade, templates);
    const payer = normalizeEmail(fix.email ?? s.email ?? '');
    const problems: BlockingCode[] = [];
    if (!firstName || !lastName) problems.push('student-name');
    if (grade == null) problems.push('student-no-grade');
    if (!payer) problems.push('student-no-email');
    if (problems.length) { for (const c of problems) block(c, oldId); continue; }

    const maths = mathsEnrollment(oldId);
    let levels: Level[];
    if (fix.levels) levels = fix.levels;
    else {
      const l = levelsFor(grade!, s.bagrut_units == null ? null : Number(s.bagrut_units), maths?.level ?? null);
      if (l.guessed) note('levels-guessed');
      levels = l.levels;
    }

    let tutorId: number | null = null;
    if (fix.tutorEmail !== undefined) {
      tutorId = tutorByEmail(fix.tutorEmail);
      if (tutorId === null) throw new Error(`the fix for student ${oldId} names a tutor who is not imported`);
    }
    if (tutorId === null && maths?.teacher_id != null) tutorId = tutorIds.get(Number(maths.teacher_id)) ?? null;
    if (tutorId === null) {
      const latest = bookings.filter(b => Number(b.student_id) === oldId && b.status === 'confirmed' && b.teacher_id != null)
        .sort((a, b) => Date.parse(b.start) - Date.parse(a.start) || b.id - a.id)[0];
      if (latest) tutorId = tutorIds.get(Number(latest.teacher_id)) ?? null;
    }
    if (tutorId === null) {
      // No owner means the owner had no email: that is already a blocking problem, and the run writes nothing.
      if (ownerId === null) { if (report.blocking.length) continue; throw new Error('no owner to import'); }
      tutorId = ownerId;
      note('tutor-reassigned');
    }

    const newId = createStudent(db, { firstName: firstName!, lastName: lastName!, grade: grade!, levels, tutorId, payerEmail: payer! }, master, at);
    studentIds.set(oldId, newId);
    studentTutor.set(oldId, tutorId);
    report.idMap.students[String(oldId)] = newId;
    report.counts.students += 1;
    const phone = (s.phone ?? '').trim();
    if (phone) db.prepare('UPDATE students SET phone = ? WHERE id = ?').run(phone, newId);
    studentContact.set(oldId, { email: payer!, phone });

    const candidates = [
      ...(old.prepare(`SELECT email FROM google_identities WHERE scope_kind = 'student' AND scope_id = ? AND provisional = 0 ORDER BY subject`)
        .all(oldId) as { email: string }[]),
      ...(old.prepare(`SELECT email FROM google_identities WHERE scope_kind = 'account' AND scope_id = ? AND provisional = 0 ORDER BY subject`)
        .all(Number(s.account_id)) as { email: string }[]),
    ].map(r => normalizeEmail(r.email)).filter((e): e is string => !!e && e !== payer);
    const distinct = [...new Set(candidates)];
    if (distinct.length) {
      addStudentEmail(db, newId, distinct[0], at);
      report.counts.secondEmails += 1;
      for (let i = 1; i < distinct.length; i++) note('second-email-dropped');
    }

    // 4. The tree, from the old statuses with their corrections.
    const events = old.prepare(`SELECT e.id, e.node_id, e.status, e.corrects, e.at FROM plan_events e JOIN plans p ON p.id = e.plan_id
      WHERE p.student_id = ? AND e.type = 'status' AND e.node_id IS NOT NULL AND e.status IS NOT NULL ORDER BY e.id`).all(oldId) as
      { id: number; node_id: number; status: OldStatusEvent['status']; corrects: number | null; at: string }[];
    const current = currentOldStatuses(events.map(e => ({
      id: Number(e.id), nodeId: Number(e.node_id), status: e.status, corrects: e.corrects == null ? null : Number(e.corrects), at: e.at,
    })));
    const nodeOf = old.prepare(`SELECT n.key, n.kind, n.visibility, p.template_id FROM plan_nodes n JOIN plans p ON p.id = n.plan_id WHERE n.id = ?`);
    const seeds: (NewTreeEvent & { oldId: number })[] = [];
    for (const [nodeId, cur] of current) {
      const node = nodeOf.get(nodeId) as { key: string; kind: string; visibility: string; template_id: string } | undefined;
      if (!node || node.kind !== 'skill') continue;
      if (node.visibility === 'hidden') { note('skill-hidden'); continue; }
      const key = masterKeyFor(node.template_id, node.key);
      if (!key || !masterKeys.has(key)) { note('skill-unknown'); continue; }
      const color = colorForOldStatus(cur.status);
      if (color === null) continue;
      seeds.push({ nodeKey: key, color, source: 'import', actorTutorId: null, ref: `old-status:${cur.eventId}`,
        at: isoOf(cur.at, `old status event ${cur.eventId}`), oldId: cur.eventId });
    }
    seeds.sort((a, b) => a.at.localeCompare(b.at) || a.oldId - b.oldId);
    if (seeds.length) {
      recordTreeEvents(db, newId, master, seeds.map(({ oldId: _oldId, ...e }) => e));
      report.counts.treeEvents += seeds.length;
    }
  }

  // 5. Future lessons, with their calendar events and their charges.
  const attached = new Set<number>();
  const setCharge = db.prepare('UPDATE charges SET amount_agorot = ?, status = ?, claimed_at = ?, paid_at = ?, updated_at = ? WHERE id = ?');
  for (const b of bookings) {
    const oldStudent = Number(b.student_id);
    if (!isFuture(b) || !studentIds.has(oldStudent)) continue;
    const minutes = Number(b.duration);
    if (minutes !== 45 && minutes !== 90 && minutes !== 135) { block('booking-minutes', Number(b.id)); continue; }
    const tutorId = (b.teacher_id != null ? tutorIds.get(Number(b.teacher_id)) : undefined) ?? studentTutor.get(oldStudent)!;
    const contact = studentContact.get(oldStudent)!;
    if (!b.mode) note('mode-missing');
    if (!contact.phone) note('phone-missing');
    const { bookingId, chargeId } = insertBooking(db, {
      studentId: studentIds.get(oldStudent)!, tutorId, start: isoOf(b.start, `booking ${b.id}`), end: isoOf(b.end, `booking ${b.id}`), minutes,
      mode: b.mode === 'in_person' ? 'in_person' : 'online', topicKey: null, topicOther: null, note: '', phone: contact.phone, contactEmail: contact.email,
    }, opts.now);
    report.counts.futureBookings += 1;
    if (b.calendar_event_id) {
      const calendarId = b.event_calendar_id ?? tutorCalendarId.get(tutorId) ?? null;
      if (calendarId) markCalendar(db, bookingId, { calendarId, eventId: b.calendar_event_id }, opts.now);
    }
    const mine = payments.filter(p => p.booking_id != null && Number(p.booking_id) === Number(b.id));
    const pay = mine.find(p => p.status !== 'void');
    if (pay) {
      attached.add(Number(pay.id));
      const amount = Number(pay.amount_agorot);
      if (pay.status === 'paid') {
        setCharge.run(amount, 'paid', null, at, at, chargeId);
        report.counts.paidFutureAgorot += amount;
      } else if (pay.claimed_at) setCharge.run(amount, 'claimed', isoOf(pay.claimed_at, `payment ${pay.id}`), null, at, chargeId);
      else setCharge.run(amount, 'owed', null, null, at, chargeId);
    } else if (mine.length) {
      // Every old payment for it was voided: the lesson is free, so its charge is cancelled.
      db.prepare("UPDATE charges SET status = 'cancelled', updated_at = ? WHERE id = ?").run(at, chargeId);
    } else {
      report.counts.planPriceAgorot += Number((db.prepare('SELECT amount_agorot FROM charges WHERE id = ?').get(chargeId) as { amount_agorot: number }).amount_agorot);
    }
  }

  // 6. Past unpaid lessons: a history-only booking carries each remaining owed payment.
  for (const p of payments) {
    const oldStudent = Number(p.student_id);
    if (p.status !== 'owed' || attached.has(Number(p.id)) || !studentIds.has(oldStudent)) continue;
    const minutes = KIND_MINUTES[p.kind];
    if (!minutes) throw new Error(`payment ${p.id} has an unknown kind`);
    const ob = p.booking_id != null ? bookingById.get(Number(p.booking_id)) : undefined;
    let start: string, end: string, mode: 'online' | 'in_person' = 'online', tutorId = studentTutor.get(oldStudent)!;
    if (ob) {
      start = isoOf(ob.start, `booking ${ob.id}`);
      const oldEnd = Date.parse(ob.end);
      end = !Number.isNaN(oldEnd) && oldEnd > Date.parse(start) ? new Date(oldEnd).toISOString() : new Date(Date.parse(start) + minutes * 60_000).toISOString();
      if (ob.mode === 'in_person') mode = 'in_person';
      if (ob.teacher_id != null && tutorIds.has(Number(ob.teacher_id))) tutorId = tutorIds.get(Number(ob.teacher_id))!;
    } else {
      let s: Date;
      try { s = israelWallTime(p.date, 16, 0); } catch { throw new Error(`payment ${p.id} has a bad date`); }
      start = s.toISOString();
      end = new Date(s.getTime() + minutes * 60_000).toISOString();
    }
    const contact = studentContact.get(oldStudent)!;
    const { bookingId, chargeId } = insertBooking(db, {
      studentId: studentIds.get(oldStudent)!, tutorId, start, end, minutes, mode, topicKey: null, topicOther: null, note: '',
      phone: contact.phone, contactEmail: contact.email,
    }, opts.now);
    db.prepare('UPDATE bookings SET history_only = 1 WHERE id = ?').run(bookingId);
    setCharge.run(Number(p.amount_agorot), p.claimed_at ? 'claimed' : 'owed', p.claimed_at ? isoOf(p.claimed_at, `payment ${p.id}`) : null, null, at, chargeId);
    report.counts.pastChargedLessons += 1;
  }

  // 7. Totals, and the money invariant.
  const sum = (status: string) => Number((db.prepare('SELECT COALESCE(SUM(amount_agorot), 0) AS n FROM charges WHERE status = ?').get(status) as { n: number }).n);
  report.counts.owedAgorot = sum('owed');
  report.counts.claimedAgorot = sum('claimed');
  const c = report.counts;
  if (!report.blocking.length && report.source.owedAgorot + c.planPriceAgorot !== c.owedAgorot + c.claimedAgorot + c.skippedOwedAgorot) {
    throw new Error('the owed amounts do not add up');
  }
  return report;
}
