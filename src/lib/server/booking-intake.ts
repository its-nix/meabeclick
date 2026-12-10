/**
 * Booking questionnaire (learner intake) — per-student reusable learning
 * context and immutable per-booking snapshots.
 *
 * Unknown stays unknown: missing fields remain null / empty array and are
 * never filled with assumed defaults. Material links are validated as Google
 * Drive/Docs HTTPS URLs and stored only — never fetched.
 */
import { handle, inTransaction } from './db.ts';
import { GRADE_LEVELS } from '../grade-levels.ts';
import type { BagrutUnits, LearnerIntake } from './booking-contracts.ts';

export type { BagrutUnits, LearnerIntake };

export const MAX_INTAKE_TEXT_LENGTH = 1000;
export const MAX_MATERIAL_LINKS = 5;

/** Grades 10–12 in the booking form's Hebrew vocabulary (normalized without geresh/gershayim). */
export const BAGRUT_GRADES: ReadonlySet<string> = new Set(['כיתה י', 'כיתה יא', 'כיתה יב']);

const ALLOWED_MATERIAL_HOSTS: ReadonlySet<string> = new Set([
  'drive.google.com',
  'docs.google.com',
]);

export const INTAKE_FIELDS = [
  'grade', 'bagrutUnits', 'schoolTopics', 'difficulties', 'goals',
  'upcomingExamDate', 'upcomingExamNote', 'materialLinks',
] as const satisfies readonly (keyof LearnerIntake)[];
export type IntakeField = (typeof INTAKE_FIELDS)[number];

export type IntakeErrors = Partial<Record<IntakeField | '_form', string>>;

/** Saved fields a family explicitly asked to remove (empty inputs never clear). */
export type IntakeClear = 'exam' | 'materialLinks' | 'schoolTopics' | 'difficulties' | 'goals';

export type ParseIntakeResult =
  | { ok: true; value: Partial<LearnerIntake>; clear: IntakeClear[] }
  | { ok: false; errors: IntakeErrors };

export interface ParseIntakeOptions {
  /** YYYY-MM-DD reference date for rejecting past exam dates (defaults to today in Asia/Jerusalem). */
  today?: string;
  /** Known or form-selected grade when not carried inside the intake payload itself. */
  grade?: string | null;
  /** The saved intake: an unchanged, already-saved exam date is not re-validated as "in the past". */
  existing?: LearnerIntake | null;
}

export interface BookingIntakeSnapshot {
  bookingId: number;
  studentId: number;
  intake: LearnerIntake;
  createdAt: string;
}

type LearnerIntakeRow = {
  student_id: number;
  grade: string | null;
  bagrut_units: number | null;
  school_topics: string | null;
  difficulties: string | null;
  goals: string | null;
  upcoming_exam_date: string | null;
  upcoming_exam_note: string | null;
  material_links: string;
  updated_at: string;
};

type BookingIntakeSnapshotRow = {
  booking_id: number;
  student_id: number;
  intake_json: string;
  created_at: string;
};

function normalizeGradeForCheck(grade: string): string {
  return grade.trim().replace(/['׳"״]/g, '').replace(/\s+/g, ' ');
}

/**
 * The booking form's grade options (src/routes/booking/+page.svelte), minus the
 * free-form "אחר". The only grade values that count as a structured fact.
 */
export const BOOKING_GRADE_LEVELS = GRADE_LEVELS;

/** The canonical booking grade a free-typed value names, or null when it is not one of them. */
export function bookingGradeLevel(grade: unknown): string | null {
  if (typeof grade !== 'string') return null;
  const value = normalizeGradeForCheck(grade).replace(/[-‐-―]/g, '–');
  return BOOKING_GRADE_LEVELS.find(level => level === value) ?? null;
}

/** True only for grades 10–12 (כיתה י / יא / יב), where Bagrut units apply. */
export function isBagrutGrade(grade: string | null | undefined): boolean {
  if (typeof grade !== 'string') return false;
  return BAGRUT_GRADES.has(normalizeGradeForCheck(grade));
}

function todayIsrael(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isAllowedMaterialUrl(raw: string): boolean {
  if (raw.length > MAX_INTAKE_TEXT_LENGTH) return false;
  if (!raw.startsWith('https://drive.google.com/') && !raw.startsWith('https://docs.google.com/')) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_MATERIAL_HOSTS.has(parsed.hostname) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port
    );
  } catch {
    return false;
  }
}

function readRawField(
  source: FormData | URLSearchParams | Record<string, unknown>,
  keys: readonly string[],
): unknown {
  if (source instanceof FormData) {
    for (const key of keys) {
      if (source.has(key)) return source.get(key);
    }
    return undefined;
  }
  if (source instanceof URLSearchParams) {
    for (const key of keys) {
      if (source.has(key)) return source.get(key);
    }
    return undefined;
  }
  for (const key of keys) {
    if (key in source && source[key] !== undefined) return source[key];
  }
  return undefined;
}

function readRepeatedField(
  source: FormData | URLSearchParams | Record<string, unknown>,
  keys: readonly string[],
): unknown {
  if (source instanceof FormData) {
    for (const key of keys) {
      if (source.has(key)) {
        const all = source.getAll(key);
        return all.length === 1 ? all[0] : all;
      }
    }
    return undefined;
  }
  if (source instanceof URLSearchParams) {
    for (const key of keys) {
      if (source.has(key)) {
        const all = source.getAll(key);
        return all.length === 1 ? all[0] : all;
      }
    }
    return undefined;
  }
  return readRawField(source, keys);
}

function parseOptionalText(
  raw: unknown,
  field: IntakeField,
  errors: IntakeErrors,
  maxLength = MAX_INTAKE_TEXT_LENGTH,
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    errors[field] = 'לא הצלחנו לקרוא את התשובה. כתבו אותה שוב.';
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) {
    errors[field] = `אפשר לכתוב עד ${maxLength} תווים`;
    return undefined;
  }
  return trimmed;
}

function parseBagrutUnits(raw: unknown): BagrutUnits | null | 'invalid' {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (!/^[345]$/.test(trimmed)) return 'invalid';
    return Number(trimmed) as BagrutUnits;
  }
  if (typeof raw === 'number') {
    if (raw === 3 || raw === 4 || raw === 5) return raw;
    return 'invalid';
  }
  return 'invalid';
}

/**
 * Validates and normalizes intake form input (FormData, URLSearchParams, or
 * plain object with `intake_*` or camelCase keys). Empty/omitted fields are
 * left out of `value` so `mergeIntake` preserves existing data.
 */
export function parseIntakeForm(input: unknown, options?: ParseIntakeOptions): ParseIntakeResult {
  const isFormLike = input instanceof FormData || input instanceof URLSearchParams;
  const isPlainObj = typeof input === 'object' && input !== null && !Array.isArray(input);
  if (!isFormLike && !isPlainObj) {
    return { ok: false, errors: { _form: 'לא הצלחנו לקרוא את השאלון. רעננו את הדף ונסו שוב.' } };
  }

  const source = input as FormData | URLSearchParams | Record<string, unknown>;
  const errors: IntakeErrors = {};
  const value: Partial<LearnerIntake> = {};

  const grade = parseOptionalText(
    readRawField(source, ['intake_grade', 'grade']),
    'grade',
    errors,
  );
  if (grade !== undefined) value.grade = grade;

  const effectiveGrade = grade ?? (typeof options?.grade === 'string' && options.grade.trim() ? options.grade.trim() : null);

  const rawUnits = readRawField(source, ['intake_bagrut_units', 'bagrutUnits', 'bagrut_units']);
  const parsedUnits = parseBagrutUnits(rawUnits);
  if (parsedUnits === 'invalid') {
    errors.bagrutUnits = 'בחרו 3, 4 או 5 יחידות לימוד';
  } else if (parsedUnits !== null) {
    if (!isBagrutGrade(effectiveGrade)) {
      errors.bagrutUnits = 'יחידות בגרות רלוונטיות רק לכיתות י–יב';
    } else {
      value.grade = effectiveGrade;
      value.bagrutUnits = parsedUnits;
    }
  }

  const schoolTopics = parseOptionalText(
    readRawField(source, ['intake_school_topics', 'schoolTopics', 'school_topics']),
    'schoolTopics',
    errors,
  );
  if (schoolTopics !== undefined) value.schoolTopics = schoolTopics;

  const difficulties = parseOptionalText(
    readRawField(source, ['intake_difficulties', 'difficulties']),
    'difficulties',
    errors,
  );
  if (difficulties !== undefined) value.difficulties = difficulties;

  const goals = parseOptionalText(
    readRawField(source, ['intake_goals', 'goals']),
    'goals',
    errors,
  );
  if (goals !== undefined) value.goals = goals;

  const rawClear = readRepeatedField(source, ['intake_clear', 'clear']);
  const clearList = (Array.isArray(rawClear) ? rawClear : rawClear == null ? [] : [rawClear])
    .filter((c): c is IntakeClear => c === 'exam' || c === 'materialLinks' || c === 'schoolTopics' || c === 'difficulties' || c === 'goals');
  const clear = [...new Set(clearList)];
  if (!clear.includes('exam')) {
    const rawExamDate = readRawField(source, ['intake_upcoming_exam_date', 'upcomingExamDate', 'upcoming_exam_date']);
    if (rawExamDate !== undefined && rawExamDate !== null) {
      if (typeof rawExamDate !== 'string') {
        errors.upcomingExamDate = 'תאריך מבחן לא תקין';
      } else {
        const trimmedDate = rawExamDate.trim();
        if (trimmedDate) {
          const today = options?.today ?? todayIsrael();
          if (trimmedDate === options?.existing?.upcomingExamDate) {
            // Unchanged saved value: nothing to update, and not an error.
          } else if (!isValidIsoDate(trimmedDate)) {
            errors.upcomingExamDate = 'התאריך לא תקין. בחרו את תאריך המבחן מהלוח.';
          } else if (trimmedDate < today) {
            errors.upcomingExamDate = 'התאריך הזה כבר עבר. בחרו את תאריך המבחן הקרוב.';
          } else {
            value.upcomingExamDate = trimmedDate;
          }
        }
      }
    }

    const upcomingExamNote = parseOptionalText(
      readRawField(source, ['intake_upcoming_exam_note', 'upcomingExamNote', 'upcoming_exam_note']),
      'upcomingExamNote',
      errors,
    );
    if (upcomingExamNote !== undefined) value.upcomingExamNote = upcomingExamNote;
  }

  const rawLinks = readRepeatedField(source, ['intake_material_links', 'materialLinks', 'material_links']);
  if (rawLinks !== undefined && rawLinks !== null) {
    let entries: string[] | null = null;
    if (typeof rawLinks === 'string') {
      entries = rawLinks
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
    } else if (Array.isArray(rawLinks)) {
      if (!rawLinks.every(item => typeof item === 'string')) {
        errors.materialLinks = 'הדביקו את הקישורים כטקסט, קישור אחד בשורה.';
      } else {
        entries = rawLinks
          .flatMap(item => item.split(/\r?\n/))
          .map(s => s.trim())
          .filter(Boolean);
      }
    } else {
      errors.materialLinks = 'לא הצלחנו לקרוא את הקישורים. הדביקו קישורים מ־Google Drive או Google Docs, קישור אחד בשורה.';
    }

    if (entries !== null && entries.length > 0) {
      if (entries.length > MAX_MATERIAL_LINKS) {
        errors.materialLinks = `אפשר לצרף עד ${MAX_MATERIAL_LINKS} קישורים`;
      } else if (!entries.every(isAllowedMaterialUrl)) {
        errors.materialLinks = 'אפשר לצרף רק קישורים מ־Google Drive או Google Docs (https://drive.google.com/ או https://docs.google.com/)';
      } else {
        value.materialLinks = [...new Set(entries)];
      }
    }
  }

  for (const field of clear) {
    if (field === 'schoolTopics' || field === 'difficulties' || field === 'goals') {
      delete value[field];
      delete errors[field];
    }
  }
  if (clear.includes('materialLinks')) { delete value.materialLinks; delete errors.materialLinks; }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value, clear };
}

function emptyIntake(studentId: number): LearnerIntake {
  return {
    studentId,
    grade: null,
    bagrutUnits: null,
    schoolTopics: null,
    difficulties: null,
    goals: null,
    upcomingExamDate: null,
    upcomingExamNote: null,
    materialLinks: [],
    updatedAt: null,
  };
}

function pickText(existing: string | null, update: string | null | undefined): string | null {
  if (typeof update === 'string') {
    const trimmed = update.trim();
    if (trimmed) return trimmed;
  }
  return existing;
}

/**
 * Merges a partial intake update into an existing record. Omitted, null, empty,
 * or whitespace-only fields keep the existing values; unknown stays null.
 */
export function mergeIntake(
  existing: LearnerIntake | null | undefined,
  update: Partial<LearnerIntake>,
): LearnerIntake {
  const base = existing ?? emptyIntake(update.studentId ?? 0);
  const studentId = update.studentId ?? base.studentId;
  const grade = pickText(base.grade, update.grade);

  let bagrutUnits: BagrutUnits | null = null;
  if (isBagrutGrade(grade)) {
    if (update.bagrutUnits === 3 || update.bagrutUnits === 4 || update.bagrutUnits === 5) {
      bagrutUnits = update.bagrutUnits;
    } else {
      bagrutUnits = base.bagrutUnits;
    }
  }

  const updateLinks = Array.isArray(update.materialLinks)
    ? update.materialLinks.map(l => l.trim()).filter(Boolean)
    : [];
  const materialLinks = updateLinks.length > 0 ? [...new Set(updateLinks)] : [...base.materialLinks];

  return {
    studentId,
    grade,
    bagrutUnits,
    schoolTopics: pickText(base.schoolTopics, update.schoolTopics),
    difficulties: pickText(base.difficulties, update.difficulties),
    goals: pickText(base.goals, update.goals),
    upcomingExamDate: pickText(base.upcomingExamDate, update.upcomingExamDate),
    upcomingExamNote: pickText(base.upcomingExamNote, update.upcomingExamNote),
    materialLinks,
    updatedAt: update.updatedAt ?? base.updatedAt,
  };
}

function parseMaterialLinksJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rowToIntake(row: LearnerIntakeRow): LearnerIntake {
  const units = row.bagrut_units === 3 || row.bagrut_units === 4 || row.bagrut_units === 5
    ? row.bagrut_units
    : null;
  return {
    studentId: row.student_id,
    grade: row.grade ?? null,
    bagrutUnits: units,
    schoolTopics: row.school_topics ?? null,
    difficulties: row.difficulties ?? null,
    goals: row.goals ?? null,
    upcomingExamDate: row.upcoming_exam_date ?? null,
    upcomingExamNote: row.upcoming_exam_note ?? null,
    materialLinks: parseMaterialLinksJson(row.material_links),
    updatedAt: row.updated_at ?? null,
  };
}

export function getLearnerIntake(studentId: number): LearnerIntake | null {
  const row = handle()
    .prepare(`SELECT * FROM learner_intake WHERE student_id = ?`)
    .get(studentId) as LearnerIntakeRow | undefined;
  return row ? rowToIntake(row) : null;
}

export function saveLearnerIntake(
  studentId: number, update: Partial<LearnerIntake>, clear: IntakeClear[] = [],
): LearnerIntake {
  return inTransaction(() => {
    const existing = getLearnerIntake(studentId);
    const merged = mergeIntake(existing, {
      ...update,
      studentId,
      updatedAt: new Date().toISOString(),
    });
    if (clear.includes('exam')) { merged.upcomingExamDate = null; merged.upcomingExamNote = null; }
    if (clear.includes('materialLinks')) merged.materialLinks = [];
    for (const field of clear) {
      if (field === 'schoolTopics' || field === 'difficulties' || field === 'goals') merged[field] = null;
    }
    handle().prepare(`
      INSERT INTO learner_intake (
        student_id, grade, bagrut_units, school_topics, difficulties,
        goals, upcoming_exam_date, upcoming_exam_note, material_links, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(student_id) DO UPDATE SET
        grade = excluded.grade,
        bagrut_units = excluded.bagrut_units,
        school_topics = excluded.school_topics,
        difficulties = excluded.difficulties,
        goals = excluded.goals,
        upcoming_exam_date = excluded.upcoming_exam_date,
        upcoming_exam_note = excluded.upcoming_exam_note,
        material_links = excluded.material_links,
        updated_at = excluded.updated_at
    `).run(
      merged.studentId,
      merged.grade,
      merged.bagrutUnits,
      merged.schoolTopics,
      merged.difficulties,
      merged.goals,
      merged.upcomingExamDate,
      merged.upcomingExamNote,
      JSON.stringify(merged.materialLinks),
      merged.updatedAt!,
    );
    return merged;
  });
}

export function getBookingIntakeSnapshot(bookingId: number): BookingIntakeSnapshot | null {
  const row = handle()
    .prepare(`SELECT * FROM booking_intake_snapshots WHERE booking_id = ?`)
    .get(bookingId) as BookingIntakeSnapshotRow | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.intake_json) as LearnerIntake;
  return {
    bookingId: row.booking_id,
    studentId: row.student_id,
    intake: parsed,
    createdAt: row.created_at,
  };
}

/**
 * Freezes the student's current intake onto a booking. Idempotent: once a
 * booking has a snapshot, subsequent calls keep the original snapshot intact.
 */
export function snapshotIntakeForBooking(bookingId: number, studentId: number): BookingIntakeSnapshot {
  return inTransaction(() => {
    const owner = handle().prepare(`SELECT student_id FROM bookings_v2 WHERE id = ?`)
      .get(bookingId) as { student_id: number } | undefined;
    if (!owner || owner.student_id !== studentId) {
      throw new Error('snapshotIntakeForBooking: booking does not belong to this student');
    }
    const intake = getLearnerIntake(studentId) ?? emptyIntake(studentId);
    const createdAt = new Date().toISOString();
    handle().prepare(`
      INSERT OR IGNORE INTO booking_intake_snapshots (booking_id, student_id, intake_json, created_at)
      VALUES (?, ?, ?, ?)
    `).run(bookingId, studentId, JSON.stringify(intake), createdAt);
    return getBookingIntakeSnapshot(bookingId)!;
  });
}

/**
 * Lists the core intake fields a student still needs to provide.
 * `bagrutUnits` is included only when grade is 10–12; optional exam details and
 * Drive links are never required.
 */
export function missingIntakeFields(
  intake: LearnerIntake | null | undefined,
  gradeOverride?: string | null,
): (keyof LearnerIntake)[] {
  const missing: (keyof LearnerIntake)[] = [];
  const effectiveGrade =
    (typeof gradeOverride === 'string' && gradeOverride.trim() ? gradeOverride.trim() : null) ??
    (intake?.grade?.trim() || null);

  if (!effectiveGrade) missing.push('grade');
  if (isBagrutGrade(effectiveGrade) && intake?.bagrutUnits == null) {
    missing.push('bagrutUnits');
  }
  if (!intake?.schoolTopics?.trim()) missing.push('schoolTopics');
  if (!intake?.difficulties?.trim()) missing.push('difficulties');
  if (!intake?.goals?.trim()) missing.push('goals');

  return missing;
}
