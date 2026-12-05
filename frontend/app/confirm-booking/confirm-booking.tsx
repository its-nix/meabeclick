'use client';

import { useRef, useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import type { BookingResponse, ConfirmationPageData } from '../../../src/lib/booking-frontend';
import { formatPrice } from '../../../src/lib/plans';
import { cardClass } from '../booking/booking-shell';
import { trackProduct } from '../../../src/lib/product-analytics';

export function ConfirmBooking({ data }: { data: ConfirmationPageData }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const requestPending = useRef(false);
  const finished = !data.valid && data.confirmed;

  async function confirm() {
    if (!data.token || requestPending.current) return;
    requestPending.current = true;
    setSending(true);
    setError('');
    try {
      const response = await fetch('/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: data.token }),
      });
      const body: BookingResponse = await response.json().catch(() => ({}));
      if (response.ok) {
        if (!response.headers.has('X-Booking-Replayed')) {
          await Promise.race([
            Promise.all([trackProduct('booking_completed'), body.repeatBooking === true && trackProduct('repeat_booking_completed')]),
            new Promise<void>(resolve => setTimeout(resolve, 750)),
          ]);
        }
        location.assign(typeof body.questionnaireBookingId === 'number' && Number.isSafeInteger(body.questionnaireBookingId)
          ? `/booking/questions/${body.questionnaireBookingId}`
          : '/portal');
        return;
      }
      setError(body.error || 'האישור לא הצליח. נסו שוב, או כתבו לנו בוואטסאפ.');
    } catch {
      setError('אין חיבור כרגע. נסו שוב בעוד רגע.');
    }
    requestPending.current = false;
    setSending(false);
  }

  return (
    <section className={`mx-auto grid max-w-lg gap-4 ${cardClass}`}>
      <h1 className="text-2xl font-bold sm:text-3xl">{data.valid
        ? 'לאשר את השיעור?'
        : finished ? 'ההזמנה כבר אושרה'
        : data.error ? 'לא הצלחנו לאשר את ההזמנה'
        : 'הקישור לא תקף'}</h1>
      {data.valid && (
        <>
          <p className="text-muted-foreground">התקבלה בקשת הזמנה עם כתובת המייל שלכם.</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-muted p-4">
            <dt>תלמיד/ה</dt><dd className="font-semibold"><bdi>{data.studentName}</bdi></dd>
            <dt>מועד</dt><dd className="font-semibold">{data.when}</dd>
            <dt>מקצוע</dt><dd className="font-semibold">{data.subject}</dd>
            {data.tutorName && <><dt>מורה</dt><dd className="font-semibold"><bdi>{data.tutorName}</bdi></dd></>}
            {data.price !== null && <><dt>מחיר</dt><dd className="font-semibold"><bdi>{formatPrice(data.price)}</bdi></dd></>}
          </dl>
        </>
      )}
      {data.valid || finished ? (
        <Button type="button" className="min-h-11 sm:justify-self-start" onClick={() => void confirm()} disabled={sending}>
          {sending ? (finished ? 'פותחים…' : 'מאשרים…') : (finished ? 'פתיחת הדף האישי' : 'כן, זה אנחנו — לאשר')}
        </Button>
      ) : (
        <>
          <p className="text-muted-foreground">{data.error || 'ייתכן שעברה יממה מאז הבקשה, או שהשיעור כבר אושר.'}</p>
          <a href="/booking" className={buttonVariants({ className: 'min-h-11 sm:justify-self-start' })}>{data.error ? 'לבחירת מועד אחר' : 'לקביעת שיעור'}</a>
        </>
      )}
      {error && <p role="alert" className="font-semibold text-destructive">{error}</p>}
      {data.valid && <p className="text-sm text-muted-foreground">לא הזמנתם? אפשר לסגור את העמוד. ההזמנה תירשם רק אחרי אישור.</p>}
    </section>
  );
}
