'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import type { Questionnaire, QuestionnaireResponse } from '../../../src/lib/booking-frontend';
import { cardClass, fieldClass } from './booking-shell';
import { IntakeFields } from './intake-fields';

export function BookingQuestions({ bookingId, initial }: { bookingId: number; initial?: QuestionnaireResponse }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(!initial);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const url = `/api/booking-questionnaire/${bookingId}`;

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        setData(await response.json() as QuestionnaireResponse);
      })
      .catch(() => { if (!controller.signal.aborted) setError('לא הצלחנו לטעון את השאלון. נסו לרענן את הדף.'); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [url, initial]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const questionnaire = data.questionnaire;
    const body = questionnaire
      ? { action: 'answer', answers: Object.fromEntries(fields), receipt: questionnaire.receipt }
      : { action: 'generate', intake: { ...Object.fromEntries(fields), intake_clear: fields.getAll('intake_clear') } };
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result: { error?: string; questionnaire?: Questionnaire } = await response.json().catch(() => ({}));
      if (!response.ok || !result.questionnaire) {
        setError(result.error || (questionnaire ? 'התשובות לא נשמרו. נסו שוב בעוד רגע.' : 'לא הצלחנו להכין את השאלות. נסו שוב בעוד רגע.'));
        return;
      }
      setData({ ...data, questionnaire: result.questionnaire });
      heading.current?.focus();
    } catch {
      setError(questionnaire ? 'התשובות לא נשלחו כי אין חיבור. נסו שוב בעוד רגע.' : 'לא הצלחנו להכין את השאלות כי אין חיבור. נסו שוב בעוד רגע.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="questions-title" className={cardClass}>
      <h2 ref={heading} tabIndex={-1} id="questions-title" className="text-xl font-bold">דקה להכנת השיעור שלכם</h2>
      {data?.questionnaire?.answers ? (
        <p role="status" className="mt-3 font-semibold text-primary">התשובות נשמרו לשיעור הזה. תודה!</p>
      ) : data?.questionnaire && !data.questionnaire.questions.length ? (
        <p role="status" className="mt-3 font-semibold text-primary">אין צורך בשאלות נוספות. כבר יש לנו את מה שצריך כדי להכין את השיעור.</p>
      ) : (
        <form onSubmit={submit} className="mt-4 grid gap-3">
          <p className="text-muted-foreground">הפרטים שכבר מסרתם שמורים אצלנו. אם אין לכם תשובה, אפשר לכתוב ״לא בטוחים״.</p>
          {data?.questionnaire ? (
            <>
              {data.questionnaire.source === 'fallback' && <p>רק שתי שאלות קצרות, וסיימנו.</p>}
              {data.questionnaire.questions.map(question => (
                <div className="grid gap-1" key={question.id}>
                  <label htmlFor={`diagnostic-${question.id}`} dir="auto" className="font-semibold">{question.text}</label>
                  <textarea id={`diagnostic-${question.id}`} name={question.id} dir="auto" maxLength={500} rows={2} required disabled={busy} className={fieldClass} />
                </div>
              ))}
            </>
          ) : data && (
            <details className="rounded-xl bg-muted p-3">
              <summary className="min-h-11 cursor-pointer content-center font-semibold">עדכון פרטי למידה (לא חובה)</summary>
              <IntakeFields intake={data.intake} grade={data.grade} disabled={busy} />
            </details>
          )}
          {busy && <p role="status">טוענים…</p>}
          {error && <p role="alert" className="font-medium text-destructive">{error}</p>}
          <Button type="submit" disabled={busy || !data} className="min-h-11 justify-self-start">
            {busy ? 'רגע…' : data?.questionnaire ? 'שמירת התשובות' : 'המשך לשאלות קצרות'}
          </Button>
        </form>
      )}
    </section>
  );
}
