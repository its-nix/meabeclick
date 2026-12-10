'use client';

import { useState } from 'react';
import type { BookingIntakeFields } from '../../../src/lib/booking-frontend';
import type { LearnerIntake } from '../../../src/lib/server/booking-contracts';
import { BOOKING_FILES } from '../../../src/lib/booking-files';
import { fieldClass } from './booking-shell';
import { FileAttach, type Attachments } from './file-attach';

const BAGRUT_GRADES = new Set(['כיתה י', 'כיתה יא', 'כיתה יב']);

const notes = [
  { key: 'schoolTopics', name: 'intake_school_topics', id: 'school-topics', label: 'מה לומדים עכשיו בבית הספר?', example: 'למשל משוואות ריבועיות או גאומטריה' },
  { key: 'difficulties', name: 'intake_difficulties', id: 'difficulties', label: 'במה הכי קשה או איפה נתקעים?', example: 'למשל בעיות מילוליות או הוכחות' },
  { key: 'goals', name: 'intake_goals', id: 'goals', label: 'מה המטרה שלכם מהשיעורים?', example: 'למשל להדביק פער או להתכונן לבגרות' },
] as const;

function savedValues(intake?: LearnerIntake | null) {
  return {
    intake_grade: intake?.grade ?? '',
    intake_bagrut_units: intake?.bagrutUnits?.toString() ?? '',
    intake_school_topics: intake?.schoolTopics ?? '',
    intake_difficulties: intake?.difficulties ?? '',
    intake_goals: intake?.goals ?? '',
    intake_upcoming_exam_date: intake?.upcomingExamDate ?? '',
    intake_upcoming_exam_note: intake?.upcomingExamNote ?? '',
    intake_material_links: intake?.materialLinks.join('\n') ?? '',
  };
}

export function intakeChanges(fields: FormData, intake?: LearnerIntake | null): BookingIntakeFields {
  const saved = savedValues(intake);
  for (const { key, name } of notes) {
    if (saved[name] && fields.has(name) && !String(fields.get(name)).trim()) fields.append('intake_clear', key);
  }
  for (const [name, value] of Object.entries(saved)) {
    if (fields.get(name) === value) fields.delete(name);
  }
  const result: BookingIntakeFields = {};
  for (const [name, value] of fields) {
    if (name !== 'intake_clear' && typeof value === 'string') result[name] = value;
  }
  const clear = fields.getAll('intake_clear').filter(value => typeof value === 'string');
  if (clear.length) result.intake_clear = clear;
  const tokens = fields.getAll(BOOKING_FILES.tokensField).filter(value => typeof value === 'string');
  delete result[BOOKING_FILES.tokensField];
  if (tokens.length) result[BOOKING_FILES.tokensField] = tokens;
  return result;
}

export function IntakeFields({
  intake, grade, errors = {}, disabled = false, attachments,
}: {
  intake?: LearnerIntake | null;
  grade?: string | null;
  errors?: Record<string, string>;
  disabled?: boolean;
  /** The booking's attached files, held by the caller so they outlive this form. Absent when the tutors' Drive cannot take files right now: the control is then not shown. */
  attachments?: Attachments;
}) {
  const [showKnown, setShowKnown] = useState(false);
  const effectiveGrade = grade?.trim() || intake?.grade?.trim() || '';
  const showBagrut = BAGRUT_GRADES.has(effectiveGrade.replace(/['׳"״]/g, '').replace(/\s+/g, ' '));
  const hasBagrut = showBagrut && Boolean(intake?.bagrutUnits);
  const hasExam = Boolean(intake?.upcomingExamDate || intake?.upcomingExamNote);
  const hasLinks = Boolean(intake?.materialLinks.length);
  const saved = savedValues(intake);
  const recap = [
    hasBagrut && `${intake?.bagrutUnits} יח״ל`,
    intake?.schoolTopics,
    intake?.difficulties && 'קשיים שמורים',
    intake?.goals && 'מטרות שמורות',
    hasExam && (intake?.upcomingExamDate ? `מבחן ב־${intake.upcomingExamDate}` : 'פרטי מבחן שמורים'),
    hasLinks && `${intake?.materialLinks.length} קישורים`,
  ].filter(Boolean).join(' · ');
  const expanded = showKnown || Boolean(
    (hasBagrut && errors.bagrutUnits)
    || notes.some(({ key }) => intake?.[key] && errors[key])
    || (hasExam && (errors.upcomingExamDate || errors.upcomingExamNote))
    || (hasLinks && errors.materialLinks),
  );
  function errorAttributes(key: string) {
    return { 'aria-invalid': Boolean(errors[key]), 'aria-describedby': errors[key] ? `err-intake-${key}` : undefined };
  }
  function errorMessage(key: string) {
    return errors[key] && <p id={`err-intake-${key}`} className="text-sm text-destructive">{errors[key]}</p>;
  }

  return (
    <fieldset disabled={disabled} className="intake-fieldset grid min-w-0 gap-3">
      <legend className="mb-2 font-bold">כמה פרטים שיעזרו לנו להכין את השיעור</legend>
      {effectiveGrade && <input type="hidden" name="intake_grade" value={effectiveGrade} />}
      {recap && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3">
          <span dir="auto" className="recap-text min-w-0 text-sm break-words">{recap}</span>
          <button type="button" className="linkish min-h-11 font-semibold text-primary underline underline-offset-2" aria-expanded={expanded} onClick={() => setShowKnown(!showKnown)}>
            {expanded ? 'סגירה' : 'עדכון פרטים'}
          </button>
        </div>
      )}
      {showBagrut && (
        <div hidden={hasBagrut && !expanded} className="grid gap-1 [&[hidden]]:hidden">
          <label htmlFor="intake-bagrut-units">יחידות לימוד לבגרות <span className="text-muted-foreground">(לא חובה)</span></label>
          <select id="intake-bagrut-units" name="intake_bagrut_units" disabled={hasBagrut && !expanded} defaultValue={saved.intake_bagrut_units} className={fieldClass} {...errorAttributes('bagrutUnits')}>
            <option value="">עוד לא ידוע</option>
            {[3, 4, 5].map(units => <option key={units} value={units}>{units} יחידות</option>)}
          </select>
          {errorMessage('bagrutUnits')}
        </div>
      )}
      {notes.map(({ key, name, id, label, example }) => (
        <div key={key} hidden={Boolean(intake?.[key]) && !expanded} className="grid gap-1 [&[hidden]]:hidden">
          <label htmlFor={`intake-${id}`}>{label} <span className="text-muted-foreground">(לא חובה)</span></label>
          <textarea id={`intake-${id}`} name={name} dir="auto" disabled={Boolean(intake?.[key]) && !expanded} defaultValue={saved[name]} maxLength={1000} rows={2} className={fieldClass} placeholder={example} {...errorAttributes(key)} />
          {errorMessage(key)}
        </div>
      ))}
        <div hidden={hasExam && !expanded} className="grid gap-3 [&[hidden]]:hidden">
          <div className="grid gap-1">
            <label htmlFor="intake-exam-date">תאריך מבחן קרוב <span className="text-muted-foreground">(לא חובה)</span></label>
            <input id="intake-exam-date" type="date" dir="ltr" name="intake_upcoming_exam_date" disabled={hasExam && !expanded} defaultValue={saved.intake_upcoming_exam_date} className={fieldClass} {...errorAttributes('upcomingExamDate')} />
            {errorMessage('upcomingExamDate')}
          </div>
          <div className="grid gap-1">
            <label htmlFor="intake-exam-note">הערה על המבחן <span className="text-muted-foreground">(לא חובה)</span></label>
            <input id="intake-exam-note" type="text" dir="auto" name="intake_upcoming_exam_note" disabled={hasExam && !expanded} maxLength={1000} defaultValue={saved.intake_upcoming_exam_note} className={fieldClass} {...errorAttributes('upcomingExamNote')} />
            {errorMessage('upcomingExamNote')}
          </div>
        </div>
      {hasExam && (
        <label hidden={!expanded} className="min-h-11 content-center text-sm">
          <input type="checkbox" className="me-2" name="intake_clear" value="exam" /> המבחן כבר עבר — למחוק את פרטי המבחן
        </label>
      )}
        <div hidden={hasLinks && !expanded} className="grid gap-1 [&[hidden]]:hidden">
          <label htmlFor="intake-material-links">קישורים לחומרים מ־Google Drive <span className="text-muted-foreground">(לא חובה)</span></label>
          <textarea id="intake-material-links" dir="ltr" name="intake_material_links" disabled={hasLinks && !expanded} defaultValue={saved.intake_material_links} rows={2} className={fieldClass} placeholder="https://drive.google.com/..." aria-invalid={Boolean(errors.materialLinks)} aria-describedby={errors.materialLinks ? 'err-intake-materialLinks' : 'hint-intake-links'} />
          {errorMessage('materialLinks') || <p id="hint-intake-links" className="text-sm text-muted-foreground">עד 5 קישורים מ־Google Drive או Google Docs, קישור אחד בשורה.</p>}
        </div>
      {hasLinks && (
        <label hidden={!expanded} className="min-h-11 content-center text-sm">
          <input type="checkbox" className="me-2" name="intake_clear" value="materialLinks" /> להסיר את הקישורים השמורים
        </label>
      )}
      {attachments && <FileAttach disabled={disabled} attachments={attachments} />}
    </fieldset>
  );
}
