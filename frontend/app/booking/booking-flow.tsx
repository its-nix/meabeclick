'use client';

import { trackProduct } from '../../../src/lib/product-analytics';

import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, MapPin, X } from 'lucide-react';
import { Dialog, RadioGroup, Tabs } from 'radix-ui';
import { Button } from '@/components/ui/button';
import type { BookingAvailability, BookingPageData, BookingPreview, BookingRequest, BookingResponse, BookingSlot } from '../../../src/lib/booking-frontend';
import { OFFICE_ADDRESS, TUTOR_PHONE } from '../../../src/lib/contact';
import { bookingDayLabel } from '../../../src/lib/dates';
import { isLessonMode, MODE_LABEL, type LessonMode } from '../../../src/lib/lesson-mode';
import { attribution, initMarketing, track } from '../../../src/lib/marketing';
import { HEARD_DETAIL_MAX, HEARD_FROM_OPTIONS } from '../../../src/lib/marketing-labels';
import { formatPrice, planFor, PLANS, RECOMMENDED_BADGE, type Plan } from '../../../src/lib/plans';
import { SUBJECT } from '../../../src/lib/subjects';
import { cardClass, fieldClass } from './booking-shell';
import { IntakeFields, intakeChanges } from './intake-fields';
import { BookingSuccess } from './booking-success';

const LEVELS = ['כיתה א–ב', 'כיתה ג–ד', 'כיתה ה–ו', 'כיתה ז', 'כיתה ח', 'כיתה ט', 'כיתה י', 'כיתה יא', 'כיתה יב', 'אחר'];
const STEPS = ['סוג שיעור', 'בחירת זמן', 'פרטי הזמנה'];
const DRAFT_KEY = 'maab-booking-google-draft';
const INITIAL_PLAN = PLANS.find(plan => plan.recommended) ?? PLANS[0];
const SELECTION = 'grid min-h-16 content-center gap-1 rounded-xl border border-border bg-card px-3 py-2 text-start transition-colors hover:border-primary data-[state=checked]:border-primary data-[state=checked]:bg-secondary aria-pressed:border-primary aria-pressed:bg-secondary';
const WA = `https://wa.me/${TUTOR_PHONE}?text=${encodeURIComponent('היי, אני רוצה לתאם שיעור')}`;
const JSON_HEADERS = { 'Content-Type': 'application/json' };

type SlotResults = { state: 'loading' | 'empty' | 'error' } | { state: 'ready'; slots: BookingSlot[]; degraded: boolean };
type Fields = {
  isSelf: boolean | null;
  name: string;
  level: string;
  request: string;
  email: string;
  phone: string;
  mode: LessonMode | null;
  heardFrom: string;
  heardDetail: string;
};
type FieldErrors = Partial<Record<keyof Fields, string>>;
type SlotDraft = Partial<Fields> & { at?: number; plan?: number; slot?: BookingSlot; pane?: number; weeks?: number };

function slotValue(value: SlotDraft['slot']): value is BookingSlot {
  return !!value && typeof value.start === 'string' && Date.parse(value.start) > Date.now()
    && typeof value.end === 'string' && typeof value.dateLabel === 'string' && typeof value.timeLabel === 'string';
}

function WhatsAppLink({ children }: { children: string }) {
  return (
    <a className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline underline-offset-4" href={WA} target="_blank" rel="noopener"
      onClick={() => track('cta_click', { target: 'whatsapp' })}>
      {children}<ArrowLeft aria-hidden="true" className="size-4" />
    </a>
  );
}

function SlotPicker({ results, selectSlot, reload }: {
  results: SlotResults;
  selectSlot: (slot: BookingSlot, event: MouseEvent<HTMLButtonElement>) => void;
  reload: () => void;
}) {
  if (results.state === 'loading') return <p role="status" className={cardClass}>בודקים זמינות…</p>;
  if (results.state === 'error' || results.state === 'empty') {
    return (
      <div role="status" className={cardClass}>
        <p className="font-semibold">{results.state === 'error' ? 'לא הצלחנו לטעון את השעות כרגע.' : 'אין שעות פנויות בשבוע הקרוב.'}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4">
          {results.state === 'error' && <Button type="button" variant="outline" onClick={reload}>נסו שוב</Button>}
          <WhatsAppLink>תיאום בוואטסאפ</WhatsAppLink>
        </div>
      </div>
    );
  }
  if (results.state !== 'ready') return null;
  const groups = new Map<string, BookingSlot[]>();
  for (const slot of results.slots) {
    const day = groups.get(slot.dateLabel);
    if (day) day.push(slot);
    else groups.set(slot.dateLabel, [slot]);
  }
  const [firstDay] = groups.keys();
  return (
    <>
      {results.degraded && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <strong>לא הצלחנו לבדוק את היומן כרגע</strong>
          <p>מוצגות שעות שעדיין פנויות באתר. אפשר לבחור שעה ונחזור אליכם לאישור.</p>
          <WhatsAppLink>תיאום בוואטסאפ</WhatsAppLink>
        </div>
      )}
      <Tabs.Root dir="rtl" defaultValue={firstDay} className={cardClass}>
        <Tabs.List aria-label="ימים פנויים" className="flex flex-wrap gap-2">
          {Array.from(groups.keys(), label => (
            <Tabs.Trigger key={label} value={label} aria-label={label} className="min-h-11 rounded-lg border border-border px-3 text-sm font-semibold hover:border-primary data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
              {bookingDayLabel(label)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {Array.from(groups, ([day, slots]) => (
          <Tabs.Content key={day} value={day} className="mt-4">
            <h3 className="mb-2 font-bold">{day}</h3>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {slots.map(slot => <Button type="button" variant="outline" key={slot.start} className="slot min-h-11" onClick={event => selectSlot(slot, event)}><bdi>{slot.timeLabel}</bdi></Button>)}
            </div>
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </>
  );
}

export function BookingFlow({ data }: { data: BookingPageData }) {
  const [plan, setPlan] = useState(INITIAL_PLAN);
  const [slot, setSlot] = useState<BookingSlot | null>(null);
  const [step, setStep] = useState<'duration' | 'slots' | 'success'>('duration');
  const [pane, setPane] = useState(1);
  const [results, setResults] = useState<SlotResults>({ state: 'loading' });
  const [tutor, setTutor] = useState<number>();
  const [notice, setNotice] = useState('');
  const [fields, setFields] = useState<Fields>({
    isSelf: null, mode: null, name: '', level: '', request: '', email: data.email ?? '',
    phone: data.phone ?? '', heardFrom: '', heardDetail: '',
  });
  const [chosen, setChosen] = useState<string>();
  const [editDetails, setEditDetails] = useState(false);
  const [editContact, setEditContact] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [intakeErrors, setIntakeErrors] = useState<Record<string, string>>({});
  const [assignment, setAssignment] = useState<BookingPreview['assignment']>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitFailed, setSubmitFailed] = useState(false);
  const [outcome, setOutcome] = useState<{ reply: BookingResponse; slot: BookingSlot; unconfirmed: boolean }>();
  const [googleBusy, setGoogleBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const intakeRef = useRef<HTMLFormElement>(null);
  const submission = useRef(false);
  const availability = useRef<AbortController>(null);
  const began = useRef(false);

  const knownFamily = data.known && data.students.length > 0;
  const sameAccount = data.known && fields.email.trim().toLowerCase() === data.email?.toLowerCase();
  const selectedStudent = sameAccount ? data.students.find(student => student.name === fields.name.trim().replace(/\s+/g, ' ')) : null;
  const intake = selectedStudent?.intake;
  const activeStep = step === 'duration' ? 1 : slot ? 3 : 2;

  function update<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields(current => ({ ...current, [key]: value }));
    setErrors(current => ({ ...current, [key]: undefined }));
  }

  function pickStudent(student: BookingPageData['students'][number]) {
    setFields(current => ({ ...current, name: student.name, level: student.intake?.grade ?? student.level, isSelf: data.isSelf }));
    setChosen(student.code);
    setEditDetails(false);
    setErrors({});
  }

  function pickOther() {
    setFields(current => ({ ...current, name: '', level: '', isSelf: null }));
    setChosen('other');
    setEditDetails(true);
    setErrors({});
  }

  async function loadSlots(selectedPlan: Plan, teacher?: number) {
    availability.current?.abort();
    const controller = new AbortController();
    availability.current = controller;
    setResults({ state: 'loading' });
    const query = new URLSearchParams({ duration: String(selectedPlan.minutes) });
    if (teacher) query.set('tutor', String(teacher));
    try {
      const response = await fetch(`/api/availability?${query}`, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error();
      const result: BookingAvailability = await response.json();
      if (controller.signal.aborted) return;
      if (result.error) throw new Error();
      setResults(result.slots?.length
        ? { state: 'ready', slots: result.slots, degraded: result.calendarConnected === false || (result.calendarFailures ?? 0) > 0 }
        : { state: 'empty' });
    } catch {
      if (!controller.signal.aborted) setResults({ state: 'error' });
    }
  }

  function saveDraft() {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...fields, at: Date.now(), plan: plan.minutes, slot, pane }));
    } catch { /* Access to storage is optional in private browsers. */ }
  }

  useEffect(() => {
    if (began.current) return;
    began.current = true;
    const url = new URL(location.href);
    initMarketing(url);
    track('booking_start');
    if (!url.searchParams.has('resume')) return;
    url.searchParams.delete('resume');
    history.replaceState(history.state, '', url.pathname + url.search);
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      sessionStorage.removeItem(DRAFT_KEY);
      if (!raw) return;
      const draft: SlotDraft = JSON.parse(raw);
      if (typeof draft.at !== 'number' || Date.now() - draft.at > 30 * 60 * 1000 || (draft.weeks ?? 1) > 1) return;
      const resumedPlan = planFor(draft.plan) ?? INITIAL_PLAN;
      const name = String(draft.name ?? '').slice(0, 100);
      const student = data.students.find(candidate => candidate.name === name);
      setFields({
        name,
        level: String(draft.level ?? '').slice(0, 60),
        request: String(draft.request ?? '').slice(0, 500),
        phone: String(draft.phone || data.phone || '').slice(0, 30),
        email: data.email ?? String(draft.email ?? '').slice(0, 254),
        mode: isLessonMode(draft.mode) ? draft.mode : null,
        isSelf: data.known ? data.isSelf : typeof draft.isSelf === 'boolean' ? draft.isSelf : null,
        heardFrom: String(draft.heardFrom ?? ''),
        heardDetail: String(draft.heardDetail ?? '').slice(0, HEARD_DETAIL_MAX),
      });
      setChosen(student?.code ?? (data.known ? 'other' : undefined));
      setEditDetails(!student);
      setPlan(resumedPlan);
      setStep('slots');
      void loadSlots(resumedPlan);
      if (slotValue(draft.slot)) {
        setSlot(draft.slot);
        setPane(draft.pane === 2 && name && draft.level && isLessonMode(draft.mode) ? 2 : 1);
      }
    } catch { /* Ignore drafts saved by older versions or unavailable storage. */ }
  }, [data]);

  useEffect(() => {
    if (step !== 'slots') heading.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (step !== 'slots' || pane !== 2 || !slot) return;
    const controller = new AbortController();
    setAssignment(undefined);
    setPreviewLoading(true);
    void fetch('/api/booking-preview', {
      method: 'POST', headers: JSON_HEADERS, signal: controller.signal,
      body: JSON.stringify({ start: slot.start, durationMin: plan.minutes, mode: fields.mode, studentCode: selectedStudent?.code, publicOnly: !sameAccount }),
    }).then(async response => {
      const result: BookingPreview | null = response.ok ? await response.json() : null;
      if (!controller.signal.aborted) setAssignment(result?.assignment);
    }).catch(() => {
      // Preview is advisory. Checkout rechecks the slot.
    }).finally(() => {
      if (!controller.signal.aborted) setPreviewLoading(false);
    });
    return () => controller.abort();
  }, [step, pane, slot, plan.minutes, fields.mode, selectedStudent?.code, sameAccount]);

  function continueWithPlan() {
    setStep('slots');
    track('booking_started');
    void trackProduct('booking_started');
    track('plan_selected', { detail: plan.kind });
    void loadSlots(plan, tutor);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  function selectSlot(value: BookingSlot, event: MouseEvent<HTMLButtonElement>) {
    opener.current = event.currentTarget;
    setSlot(value);
    setPane(1);
    setSubmitError('');
    setIntakeErrors({});
    setErrors({});
    if (!chosen && data.students.length === 1) pickStudent(data.students[0]);
    track('time_selected');
    void trackProduct('booking_slot_selected');
  }

  function changePane(next: number) {
    if (next < pane) void trackProduct('booking_form_back');
    setPane(next);
    setSubmitError('');
    if (scroller.current) scroller.current.scrollTop = 0;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.matches('input, select, textarea') && scroller.current?.contains(active)) return;
      scroller.current?.querySelector<HTMLElement>(next === 2 ? '#inp-email, #contact-summary' : '#learner-details')?.focus({ preventScroll: true });
    });
  }

  function announceErrors(next: FieldErrors) {
    setErrors(next);
    requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-field-error]')?.focus());
  }

  function validateLearner(): boolean {
    const next: FieldErrors = {};
    if (fields.isSelf === null) next.isSelf = 'בחרו מי לומד';
    if (!fields.mode) next.mode = 'בחרו אונליין או פנים מול פנים';
    if (!knownFamily || editDetails || chosen) {
      if (!fields.name.trim()) next.name = fields.isSelf ? 'צריך את השם שלך' : 'צריך את שם התלמיד/ה';
      if (!fields.level) {
        next.level = 'בחרו כיתה או רמה';
        setEditDetails(true);
      }
    }
    if (Object.keys(next).length) {
      announceErrors(next);
      return false;
    }
    setErrors({});
    return true;
  }

  function closeSheet() {
    if (!submission.current) setSlot(null);
  }

  async function submitBooking() {
    if (!slot || !intakeRef.current || submission.current) return;
    const next: FieldErrors = {};
    const email = fields.email.trim();
    const phone = fields.phone.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = email ? 'הכתובת לא נראית תקינה' : 'צריך מייל כדי לשלוח את הקישור לדף האישי';
    if (!/^0\d{8,9}$/.test(phone.replace(/[\s-]/g, ''))) next.phone = phone ? 'הזינו מספר טלפון ישראלי, למשל 0541234567' : 'צריך מספר טלפון';
    if (Object.keys(next).length) {
      setEditContact(true);
      announceErrors(next);
      return;
    }
    const attrib = attribution();
    const request: BookingRequest = {
      name: fields.name.trim(), subject: SUBJECT, level: fields.level, request: fields.request.trim(),
      email, phone, isSelf: !!fields.isSelf, start: slot.start, end: slot.end, durationMin: plan.minutes,
      mode: fields.mode, intake: intakeChanges(new FormData(intakeRef.current), intake),
      ...(attrib ? { attribution: attrib } : {}),
      ...(data.askSource ? { heardFrom: fields.heardFrom || 'unknown' } : {}),
      ...(data.askSource && fields.heardFrom === 'other' && fields.heardDetail.trim() ? { heardDetail: fields.heardDetail.trim() } : {}),
    };
    const unconfirmed = results.state === 'ready' && results.degraded;
    submission.current = true;
    setSubmitting(true);
    setSubmitError('');
    setIntakeErrors({});
    setSubmitFailed(false);
    track('booking_submitted');
    void trackProduct('booking_submitted');
    try {
      const response = await fetch('/api/book', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request) });
      const reply: BookingResponse = await response.json().catch(() => ({}));
      if (response.status === 400 && reply.error) {
        void trackProduct('booking_failed');
        setSubmitError(reply.error);
        if (reply.intakeErrors) {
          setIntakeErrors(reply.intakeErrors);
          requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
        }
      } else if (response.status === 409 && reply.code === 'TUTOR_BUSY' && typeof reply.tutorId === 'number' && Number.isInteger(reply.tutorId)) {
        void trackProduct('booking_time_unavailable');
        setTutor(reply.tutorId);
        setSlot(null);
        setNotice(reply.error || 'השעה הזאת לא פנויה אצל המורה שלכם');
        void loadSlots(plan, reply.tutorId);
      } else if (response.status === 409) {
        void trackProduct('booking_time_unavailable');
        setSubmitError(reply.error || 'השעה הזו כבר נתפסה. בחרו מועד אחר.');
        void loadSlots(plan, tutor);
      } else if (reply.awaitingConfirmation || reply.ok || reply.fallback) {
        if (reply.awaitingConfirmation) {
          void trackProduct('booking_awaiting_confirmation');
        } else {
          void trackProduct('booking_completed');
          if (reply.repeatBooking === true) void trackProduct('repeat_booking_completed');
          if (reply.accountCreated === true) void trackProduct('registration_completed');
        }
        setOutcome({ reply, slot, unconfirmed: unconfirmed || !!reply.fallback });
        opener.current = null;
        setStep('success');
        setSlot(null);
      } else {
        throw new Error();
      }
    } catch {
      void trackProduct('booking_failed');
      setSubmitError('לא הצלחנו לשמור את ההזמנה. נסו שוב, או שלחו לנו הודעה בוואטסאפ.');
      setSubmitFailed(true);
    } finally {
      submission.current = false;
      setSubmitting(false);
    }
  }

  function submitIntake(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitBooking();
  }

  function invalid(key: keyof Fields) {
    return { 'aria-invalid': Boolean(errors[key]), 'aria-describedby': errors[key] ? `err-${key}` : undefined };
  }
  function fieldError(key: keyof Fields) {
    return errors[key] && <p id={`err-${key}`} tabIndex={-1} data-field-error className="text-sm text-destructive">{errors[key]}</p>;
  }

  if (step === 'success' && outcome) {
    return <BookingSuccess {...outcome} plan={plan} name={fields.name} email={fields.email.trim()} mode={fields.mode} level={fields.level} isSelf={!!fields.isSelf} />;
  }

  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="text-3xl leading-tight font-extrabold outline-none sm:text-5xl">הזמנת שיעור</h1>
      <ol aria-label="שלבי ההזמנה" className="my-3 grid grid-cols-3 gap-1 rounded-2xl border border-border bg-card p-1 shadow-paper sm:my-7 sm:gap-2 sm:p-1.5">
        {STEPS.map((label, index) => (
          <li key={label} aria-current={index + 1 === activeStep ? 'step' : undefined}
            className="flex min-h-9 items-center gap-1.5 rounded-xl px-1.5 text-xs font-bold text-muted-foreground aria-[current=step]:bg-secondary aria-[current=step]:text-primary sm:min-h-10 sm:gap-2 sm:px-2.5 sm:text-sm">
            <span aria-hidden="true" className={`grid size-6 shrink-0 place-items-center rounded-full ${index + 1 <= activeStep ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>
              {index + 1 < activeStep ? <Check className="size-3.5" /> : index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      {step === 'duration' ? (
        <section className={cardClass + ' grid gap-3 leading-normal max-sm:p-3 sm:gap-5'} aria-labelledby="duration-heading">
          <h2 id="duration-heading" className="text-lg font-extrabold sm:text-2xl">כמה זמן תרצו ללמוד?</h2>
          <RadioGroup.Root aria-label="סוג שיעור" dir="rtl" value={String(plan.minutes)}
            onValueChange={value => { const nextPlan = planFor(value); if (nextPlan) setPlan(nextPlan); }}
            className="grid gap-2 sm:grid-cols-3 sm:gap-3">
            {PLANS.map(item => (
              <RadioGroup.Item key={item.minutes} value={String(item.minutes)}
                className={`dur-card ${SELECTION} grid-cols-[1fr_auto] items-center gap-x-2 max-sm:min-h-14 max-sm:py-1.5 sm:min-h-36 sm:grid-cols-1 sm:gap-2 sm:p-4`}>
                <span className="font-bold sm:text-lg">{item.name} <span className="ms-1 text-sm font-medium text-muted-foreground">{item.minutes} דקות</span></span>
                <bdi className="font-bold text-primary">{formatPrice(item.shekels)}</bdi>
                <span className="col-span-2 text-xs text-muted-foreground sm:col-span-1 sm:text-sm">{item.description}</span>
                {item.recommended && <span className="col-span-2 text-xs font-semibold text-primary sm:col-span-1">{RECOMMENDED_BADGE}</span>}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
          <Button type="button" className="min-h-11 sm:justify-self-start" onClick={continueWithPlan}>
            המשך עם {plan.name} · <bdi>{formatPrice(plan.shekels)}</bdi><ArrowLeft aria-hidden="true" className="size-4" />
          </Button>
        </section>
      ) : (
        <section className="grid gap-4" aria-labelledby="slots-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="slots-heading" className="text-xl font-bold">מתי נוח לכם?</h2>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => { availability.current?.abort(); setStep('duration'); }}>
              <ArrowRight aria-hidden="true" className="size-4" /> החלף סוג שיעור
            </Button>
          </div>
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Clock3 aria-hidden="true" className="size-4" /> {plan.name} · {plan.minutes} דקות · <bdi>{formatPrice(plan.shekels)}</bdi></p>
          {notice && <p role="status" className="rounded-xl bg-muted p-3">{notice} אלה השעות הפנויות אצל המורה שלכם.</p>}
          <SlotPicker results={results} selectSlot={selectSlot} reload={() => void loadSlots(plan, tutor)} />
        </section>
      )}

      <Dialog.Root open={!!slot} onOpenChange={open => { if (!open) closeSheet(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45" />
          <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 mx-auto grid max-h-[100dvh] w-full max-w-xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-t-3xl border border-border bg-card shadow-xl sm:inset-y-0 sm:my-auto sm:max-h-[min(90dvh,52rem)] sm:rounded-3xl"
            onCloseAutoFocus={event => { event.preventDefault(); (opener.current?.isConnected ? opener.current : heading.current)?.focus({ preventScroll: true }); }}
            onEscapeKeyDown={event => { if (submitting) event.preventDefault(); }}
            onPointerDownOutside={event => { if (submitting) event.preventDefault(); }}>
            <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <Dialog.Title className="text-xl font-bold">{pane === 1 ? 'פרטי השיעור' : 'איך נשאר בקשר?'}</Dialog.Title>
                <Dialog.Description className="sheet-when mt-1 flex items-start gap-1.5 text-sm text-muted-foreground"><CalendarDays aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{slot?.dateLabel} · <bdi>{slot?.timeLabel}</bdi> · {plan.name}</Dialog.Description>
                {pane === 2 && (
                  <div className="sheet-assignment mt-2 text-sm" role="status">
                    {previewLoading ? 'בודקים מי פנוי ללמד…' : assignment ? (
                      <><span>{assignment.continuity ? 'המורה הקבוע/ה שלכם' : sameAccount ? 'המורה לשיעור' : 'המורה הצפוי/ה לשיעור'}</span>{' '}<b dir="auto">{assignment.teacherName}</b></>
                    ) : 'השיבוץ ייבדק בשליחת ההזמנה.'}
                  </div>
                )}
              </div>
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" aria-label="סגירה" className="size-11 shrink-0" disabled={submitting}><X aria-hidden="true" className="size-5" /></Button>
              </Dialog.Close>
            </div>
            <div ref={scroller} className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
              {data.googleEnabled && !data.known && (
                <form method="POST" action="/auth/google/start" className="mb-4 grid gap-1 rounded-xl bg-muted p-3"
                  onSubmit={() => { saveDraft(); setGoogleBusy(true); }}>
                  <input type="hidden" name="intent" value="login" />
                  <input type="hidden" name="next" value="/booking?resume=1" />
                  <Button type="submit" variant="outline" className="min-h-11 justify-self-start" disabled={googleBusy || submitting}>{googleBusy ? 'עוברים ל־Google…' : 'המשך עם Google'}</Button>
                  <p className="text-sm text-muted-foreground">נשמור את הבחירה ונמלא את הפרטים שכבר ידועים.</p>
                </form>
              )}
              {pane === 1 && (
                <div id="learner-details" tabIndex={-1} className="grid gap-4">
                  <fieldset className="grid min-w-0 gap-2">
                    <legend className="mb-2 font-bold">מי לומד?</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {knownFamily && !editDetails ? (
                        <>
                          {data.students.map(student => (
                            <button key={student.code} type="button" className={`pick-card ${SELECTION}`} aria-pressed={chosen === student.code} onClick={() => pickStudent(student)}>
                              <span className="font-bold"><span aria-hidden="true">{student.emoji} </span><bdi>{student.name}</bdi></span>
                              <span className="text-xs text-muted-foreground">{[student.subject, student.level].filter(Boolean).join(' · ')}</span>
                            </button>
                          ))}
                          <button type="button" className={`pick-card ${SELECTION}`} onClick={pickOther}>מישהו אחר</button>
                        </>
                      ) : (
                        <>
                          <button type="button" className={`who-card ${SELECTION}`} aria-pressed={fields.isSelf === false} onClick={() => update('isSelf', false)}>הילד/ה שלי</button>
                          <button type="button" className={`who-card ${SELECTION}`} aria-pressed={fields.isSelf === true} onClick={() => update('isSelf', true)}>אני</button>
                        </>
                      )}
                    </div>
                    {fieldError('isSelf')}
                  </fieldset>
                  {knownFamily && !editDetails && chosen && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 text-sm">
                      <span>{[SUBJECT, fields.level].filter(Boolean).join(' · ')}</span>
                      <Button type="button" variant="ghost" className="min-h-11" onClick={() => setEditDetails(true)}>שינוי פרטים</Button>
                    </div>
                  )}
                  {(!knownFamily || editDetails) && (
                    <>
                      <div className="grid gap-1">
                        <label htmlFor="inp-name" className="font-semibold">{fields.isSelf ? 'השם שלך' : 'שם התלמיד/ה'}</label>
                        <input id="inp-name" type="text" dir="auto" className={fieldClass} value={fields.name} placeholder="ישראל ישראלי"
                          onChange={event => update('name', event.currentTarget.value)} {...invalid('name')} />
                        {fieldError('name')}
                      </div>
                      <div className="grid gap-1">
                        <label htmlFor="inp-level" className="font-semibold">כיתה / רמה</label>
                        <select id="inp-level" className={fieldClass} value={fields.level} onChange={event => update('level', event.currentTarget.value)} {...invalid('level')}>
                          <option value="">בחרו רמה…</option>
                          {LEVELS.map(level => <option key={level}>{level}</option>)}
                          {fields.level && !LEVELS.includes(fields.level) && <option>{fields.level}</option>}
                        </select>
                        {fieldError('level')}
                      </div>
                    </>
                  )}
                  {(!knownFamily || editDetails || chosen) && (
                    <div className="grid gap-1">
                      <label htmlFor="inp-request" className="font-semibold">יש משהו שחשוב שנתמקד בו בשיעור? <span className="font-normal text-muted-foreground">(לא חובה)</span></label>
                      <textarea id="inp-request" dir="auto" rows={2} maxLength={500} className={fieldClass} value={fields.request}
                        placeholder="נושא למבחן, תרגיל שנתקעתם בו או בקשה להמשך" onChange={event => update('request', event.currentTarget.value)} />
                    </div>
                  )}
                  <fieldset>
                    <legend className="mb-2 flex items-center gap-1.5 font-bold"><MapPin aria-hidden="true" className="size-4" /> איפה לומדים?</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {(['online', 'in_person'] as const).map(mode => (
                        <button key={mode} type="button" className={`who-card ${SELECTION}`} aria-pressed={fields.mode === mode} onClick={() => update('mode', mode)}>
                          <span className="font-bold">{MODE_LABEL[mode]}</span>
                          <span className="text-xs text-muted-foreground">{mode === 'online' ? 'ב־Google Meet' : OFFICE_ADDRESS}</span>
                        </button>
                      ))}
                    </div>
                    {fieldError('mode')}
                  </fieldset>
                </div>
              )}
              <div hidden={pane !== 2}>
                <div className="grid gap-4">
                  {data.known && !editContact && fields.email && fields.phone ? (
                    <div id="contact-summary" tabIndex={-1} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-3">
                      <div className="grid min-w-0 gap-1 text-sm [overflow-wrap:anywhere]"><bdi>{fields.email}</bdi><bdi>{fields.phone}</bdi></div>
                      <Button type="button" variant="ghost" className="min-h-11" disabled={submitting} onClick={() => setEditContact(true)}>עדכון פרטים</Button>
                    </div>
                  ) : (
                    <>
                      <div className="grid gap-1">
                        <label htmlFor="inp-email" className="font-semibold">מייל</label>
                        <input id="inp-email" type="email" inputMode="email" autoComplete="email" dir="ltr"
                          placeholder="name@example.com" value={fields.email} className={fieldClass} disabled={submitting}
                          onChange={event => update('email', event.currentTarget.value)} {...invalid('email')} />
                        {fieldError('email') || <p className="text-sm text-muted-foreground">לשם נשלח את הקישור לדף האישי.</p>}
                      </div>
                      <div className="grid gap-1">
                        <label htmlFor="inp-phone" className="font-semibold">טלפון</label>
                        <input id="inp-phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr"
                          placeholder="0541234567" value={fields.phone} className={fieldClass} disabled={submitting}
                          onChange={event => update('phone', event.currentTarget.value)} {...invalid('phone')} />
                        {fieldError('phone') || <p className="text-sm text-muted-foreground">נשתמש במספר כדי לתאם את השיעור.</p>}
                      </div>
                    </>
                  )}
                  {data.askSource && (
                    <div className="grid gap-1">
                      <label htmlFor="inp-heard-from" className="font-semibold">איך שמעתם עלינו? <span className="font-normal text-muted-foreground">(לא חובה)</span></label>
                      <select id="inp-heard-from" value={fields.heardFrom} className={fieldClass} disabled={submitting} onChange={event => {
                        const value = event.currentTarget.value;
                        setFields(current => ({ ...current, heardFrom: value, heardDetail: value === 'other' ? current.heardDetail : '' }));
                      }}>
                        <option value="">בחרו…</option>
                        {HEARD_FROM_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </div>
                  )}
                  {data.askSource && fields.heardFrom === 'other' && (
                    <div className="grid gap-1">
                      <label htmlFor="inp-heard-detail" className="font-semibold">ספרו בקצרה <span className="font-normal text-muted-foreground">(לא חובה)</span></label>
                      <input id="inp-heard-detail" type="text" dir="auto" maxLength={HEARD_DETAIL_MAX}
                        value={fields.heardDetail} className={fieldClass} disabled={submitting} onChange={event => update('heardDetail', event.currentTarget.value)} />
                      <p className="text-sm text-muted-foreground">הטקסט נשמר להזמנה הזאת בלבד.</p>
                    </div>
                  )}
                  <form ref={intakeRef} id="booking-intake" onSubmit={submitIntake} className="rounded-xl border border-border p-3">
                    <IntakeFields key={selectedStudent?.code ?? 'new'} intake={intake} grade={fields.level} errors={intakeErrors} disabled={submitting} />
                  </form>
                </div>
              </div>
              {submitError && <p role="alert" className="mt-3 rounded-lg border border-destructive p-3 text-sm font-semibold text-destructive">{submitError}</p>}
              {submitFailed && <WhatsAppLink>שליחת הודעה בוואטסאפ</WhatsAppLink>}
            </div>
            <div className="sheet-foot grid gap-2 border-t border-border bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
              <div className="flex gap-2">
                {pane === 2 && <Button type="button" variant="outline" className="min-h-11" disabled={submitting} onClick={() => changePane(1)}><ArrowRight aria-hidden="true" className="size-4" /> חזרה</Button>}
                {pane === 1 ? (
                  <Button type="button" key="details-continue" data-ux-rage className="btn-primary min-h-11 flex-1" onClick={event => {
                    event.preventDefault();
                    if (validateLearner()) changePane(2);
                  }}>המשך <ArrowLeft aria-hidden="true" className="size-4" /></Button>
                ) : (
                  <Button key="booking-confirm" type="submit" form="booking-intake" data-ux-rage className="btn-primary min-h-11 flex-1" disabled={submitting}>
                    {submitting ? 'שולחים הזמנה…' : <>אישור הזמנה · <bdi>{formatPrice(plan.shekels)}</bdi></>}
                  </Button>
                )}
              </div>
              {pane === 2 && <p className="text-xs text-muted-foreground">אם נדרש אישור במייל, המועד יאושר לאחר לחיצה על הקישור.</p>}
              <p className="text-xs text-muted-foreground">
                בהזמנת שיעור אתם מאשרים את{' '}
                <a href="/terms" target="_blank" rel="noopener" className="underline underline-offset-2">התקנון</a>{' '}
                ו<a href="/privacy" target="_blank" rel="noopener" className="underline underline-offset-2">מדיניות הפרטיות</a>.
              </p>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
