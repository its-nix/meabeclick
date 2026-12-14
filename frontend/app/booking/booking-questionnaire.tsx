'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { QuestionnaireResponse } from '../../../src/lib/booking-frontend';
import type { QuizResponse } from '../../../src/lib/server/quiz/types';
import { BookingQuestions } from './booking-questions';
import { BookingQuiz } from './booking-quiz';
import { cardClass } from './booking-shell';

export type BookingQuestionnaireResponse = QuestionnaireResponse | { questionnaire: QuizResponse };

// The booking confirmation has no server-rendered questionnaire state yet.
export function BookingQuestionnaire({ bookingId, initial, embedded = true }: {
  bookingId: number; initial?: BookingQuestionnaireResponse; embedded?: boolean;
}) {
  const [data, setData] = useState(initial);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    void fetch(`/api/booking-questionnaire/${bookingId}`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        setData(await response.json() as BookingQuestionnaireResponse);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [bookingId, attempt, initial]);

  if (!data) return <section className={cardClass}>
    {failed ? <>
      <p role="alert">לא הצלחנו לפתוח את השאלות לקראת השיעור.</p>
      <Button variant="outline" type="button" className="mt-2" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>לנסות שוב</Button>
    </> : <p role="status">בודקים אילו שאלות מחכות לכם…</p>}
  </section>;
  if (data.questionnaire?.version === 3) return <BookingQuiz bookingId={bookingId} initial={data.questionnaire} headingLevel={embedded ? 2 : 1} />;
  return <>
    {!embedded && <h1 className="mb-5 text-3xl font-bold sm:text-4xl">שאלון לקראת השיעור</h1>}
    <BookingQuestions bookingId={bookingId} initial={data as QuestionnaireResponse}
      onQuiz={questionnaire => setData({ questionnaire })} />
    {!embedded && <a className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2" href="/portal">פתיחת הדף האישי</a>}
  </>;
}
