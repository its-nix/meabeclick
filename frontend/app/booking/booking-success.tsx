'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Link2, Printer } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import type { BookingResponse, BookingSlot } from '../../../src/lib/booking-frontend';
import { OFFICE_ADDRESS, TUTOR_PHONE } from '../../../src/lib/contact';
import { MODE_LABEL, type LessonMode } from '../../../src/lib/lesson-mode';
import { formatPrice, type Plan } from '../../../src/lib/plans';
import { SUBJECT } from '../../../src/lib/subjects';
import { contactTutor } from '../../../src/lib/tutors';
import { BookingQuestions } from './booking-questions';
import { cardClass } from './booking-shell';
import { canTrackProduct, trackProduct } from '../../../src/lib/product-analytics';

export function BookingSuccess({ reply, slot, plan, name, level, email, mode, isSelf, unconfirmed }: {
  reply: BookingResponse; slot: BookingSlot; plan: Plan; name: string; level: string; email: string;
  mode: LessonMode | null; isSelf: boolean; unconfirmed: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<'hidden' | 'available' | 'sent'>('hidden');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    if (canTrackProduct()) setFeedback('available');
  }, []);

  const awaiting = !!reply.awaitingConfirmation;
  const pending = !!reply.pending;
  const booked = !awaiting && !pending;
  const portal = booked ? reply.portal : null;
  const title = awaiting ? 'כמעט סיימנו: אשרו במייל' : pending ? 'הבקשה נקלטה' : unconfirmed ? 'הבקשה התקבלה!' : 'השיעור נקבע!';
  const place = mode === 'in_person' ? `${MODE_LABEL.in_person} · ${OFFICE_ADDRESS}` : `${MODE_LABEL.online} · Google Meet`;
  const rows = [
    ['מועד', <>{slot.dateLabel} · <bdi>{slot.timeLabel}</bdi></>],
    ['שיעור', `${plan.name} · ${plan.minutes} דקות`],
    ['מחיר', <bdi>{formatPrice(plan.shekels)}</bdi>],
    ['איפה', place],
    [isSelf ? 'שם' : 'תלמיד/ה', <bdi>{name.trim()}</bdi>],
    ['מקצוע ורמה', `${SUBJECT} · ${level}`],
  ] as const;

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch { /* The plain link remains available for manual copying. */ }
  }

  return (
    <div className="mx-auto grid max-w-xl gap-4">
      <section className={cardClass} aria-labelledby="confirmation-title">
        <CalendarCheck aria-hidden="true" className="mb-2 size-7 text-primary print:hidden" />
        <h1 id="confirmation-title" ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none sm:text-3xl">{title}</h1>
        {awaiting && <p className="mt-2 text-muted-foreground">שלחנו אל <bdi>{email}</bdi> מייל עם כפתור לאישור. השעה שמורה לכם עד האישור.</p>}
        {pending && <p className="mt-2 text-muted-foreground">נאשר את המועד ונשלח את הדף האישי לאחר שנשלים את הרישום.</p>}
        {booked && unconfirmed && <p className="mt-2 text-muted-foreground">לא הצלחנו לבדוק את היומן ברגע ההזמנה. נאשר את המועד ונעדכן אתכם.</p>}
        <dl className="bk-summary mt-4 divide-y divide-border">
          {rows.map(([key, value]) => <div key={key} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 py-2"><dt className="text-muted-foreground">{key}</dt><dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd></div>)}
        </dl>
        {booked && mode === 'online' && (
          reply.place?.href ? (
            <div className="mt-3 rounded-lg bg-muted p-3 print:hidden">
              <a className="inline-flex min-h-11 items-center font-bold text-primary underline underline-offset-2" href={reply.place.href} target="_blank" rel="noopener">פתיחת Google Meet</a>
              <p className="text-sm text-muted-foreground">זה הקישור הקבוע של המורה. שמרו אותו לשיעור.</p>
            </div>
          ) : <p className="mt-3 text-sm text-muted-foreground">נשלח את קישור Google Meet בנפרד לפני השיעור.</p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">אישור פרטי הזמנה בלבד. אינו קבלה, חשבונית או אישור תשלום.</p>
        <Button type="button" variant="outline" onClick={() => window.print()} className="mt-3 min-h-11 print:hidden"><Printer aria-hidden="true" className="size-4" /> הדפסה / שמירה כ־PDF</Button>
      </section>
      <div className="grid gap-4 print:hidden">
        {!awaiting && feedback !== 'hidden' && (
          <section className={cardClass} data-analytics-block>
            {feedback === 'sent' ? <p role="status">תודה על המשוב</p> : <>
              <h2 className="font-semibold">היה לכם קל להזמין?</h2>
              <div className="mt-2 flex gap-2">
                <Button type="button" variant="outline" onClick={() => { void trackProduct('feedback_booking_easy'); setFeedback('sent'); }}>כן</Button>
                <Button type="button" variant="outline" onClick={() => { void trackProduct('feedback_booking_difficult'); setFeedback('sent'); }}>לא</Button>
              </div>
            </>}
          </section>
        )}
        {booked && typeof reply.questionnaireBookingId === 'number' && Number.isSafeInteger(reply.questionnaireBookingId) && <BookingQuestions bookingId={reply.questionnaireBookingId} />}
        {portal && (
          <section aria-label="הדף האישי" className={`grid gap-3 ${cardClass}`}>
            <a className={buttonVariants({ className: 'handoff-primary min-h-11 justify-self-start' })} href={portal.link}>פתיחת הדף האישי</a>
            <details>
              <summary className="min-h-11 cursor-pointer content-center font-semibold">שמירת הקישור או שליחה</summary>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button type="button" variant="outline" className="min-h-11" onClick={() => void copyLink(portal.link)}><Link2 aria-hidden="true" className="size-4" /> {copied ? 'הקישור הועתק' : 'העתקת הקישור'}</Button>
                <a href={`https://wa.me/?text=${encodeURIComponent(`הדף האישי במאה בקליק:\n${portal.link}`)}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center font-semibold text-primary underline">שליחה לוואטסאפ</a>
              </div>
              <p className="mt-2 break-all rounded-lg bg-muted p-2 text-sm" dir="ltr">{portal.link}</p>
            </details>
            <p className="text-sm text-muted-foreground">{reply.familyEmailed ? <>שלחנו את הקישור גם למייל <bdi>{email}</bdi></> : 'אפשר תמיד לבקש קישור חדש מדף הכניסה.'}</p>
          </section>
        )}
        {booked && !portal && reply.linkEmailed && (
          <section aria-label="הדף האישי" className={cardClass}>
            <h2 className="font-bold">כבר יש לכם דף אישי אצלנו</h2>
            <p className="mt-1 text-sm text-muted-foreground">שלחנו קישור למייל שאיתו נרשמתם. <a href="/portal" className="font-semibold text-primary underline">אפשר לבקש קישור חדש</a>.</p>
          </section>
        )}
        <p className="text-sm text-muted-foreground">שאלות? <a className="font-semibold text-primary underline" href={`tel:+${TUTOR_PHONE}`}>שיחה עם {contactTutor().name}</a></p>
      </div>
    </div>
  );
}
