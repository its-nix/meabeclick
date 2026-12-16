'use client';

import { ArrowLeft, Backpack, Check, LoaderCircle, Star, UserRound } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { HydrationNotice } from '@/components/hydration-notice';
import { Button } from '@/components/ui/button';
import { QuizText } from '@/components/quiz-text';
import { useHydrated } from '@/lib/use-hydrated';
import { withQuizTimeout } from '../../../src/lib/quiz-request';
import { compactQuizTiles } from '../../../src/lib/quiz-tile-layout';
import type { Player, QuizResponse } from '../../../src/lib/server/quiz/types';
import { fieldClass } from './booking-shell';
import styles from './booking-quiz.module.css';

// Polls wait 1 s (plus the request); 30 covers the server's 20 s selection deadline.
const POLL_LIMIT = 30;
const SAVE_PAUSE = 680;
const NOTE_LIMIT = 500;
const PERSONAL_PAGE = '/portal';
const players = [
  { id: 'student', label: 'התלמיד/ה', Icon: Backpack },
  { id: 'parent', label: 'הורה', Icon: UserRound },
] as const;

type Action = { action: 'player'; answeredBy: Player }
  | { action: 'answer'; receipt: string; node: string; choice: string }
  | { action: 'note'; receipt: string; note: string };

function PersonalPage({ button = false }: { button?: boolean }) {
  const link = <a href={PERSONAL_PAGE} className={button ? undefined : styles.personalPage}>
    פתיחת הדף האישי <ArrowLeft size={17} aria-hidden="true" />
  </a>;
  return button ? <Button asChild variant="outline">{link}</Button> : link;
}

function Stars({ count, total, collecting = false }: { count: number; total: number; collecting?: boolean }) {
  return (
    <span className={styles.stars} role="img" aria-label={`${count} מתוך ${total} תשובות נשמרו`}>
      {Array.from({ length: total }, (_, index) =>
        <Star key={index} aria-hidden="true" data-earned={index < count}
          data-collected={collecting && index === count - 1} strokeWidth={2} />)}
    </span>
  );
}

class QuizPageClosed extends Error {}

function checkQuizAccess(response: Response) {
  if (response.status === 401 || response.status === 404) throw new QuizPageClosed();
}

async function loadQuiz(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  checkQuizAccess(response);
  if (!response.ok) throw new Error();
  const { questionnaire } = await response.json() as { questionnaire?: QuizResponse };
  if (questionnaire?.version !== 3) throw new Error();
  return questionnaire;
}

function moveBetweenTiles(event: KeyboardEvent<HTMLDivElement>) {
  const offsets: Record<string, number> = { ArrowDown: 1, ArrowLeft: 1, ArrowUp: -1, ArrowRight: -1 };
  const offset = offsets[event.key];
  if (!offset) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const current = buttons.findIndex(button => button === document.activeElement);
  if (current < 0) return;
  const grid = event.currentTarget.querySelector('[data-tile-grid]') ?? event.currentTarget;
  const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  const step = vertical ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
  const next = Math.max(0, Math.min(current + offset * step, buttons.length - 1));
  event.preventDefault();
  buttons[next]?.focus();
}

export function BookingQuiz({ bookingId, initial, headingLevel = 1 }: {
  bookingId: number; initial: QuizResponse; headingLevel?: 1 | 2;
}) {
  const url = `/api/booking-questionnaire/${bookingId}`;
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const [quiz, setQuiz] = useState(initial);
  const [player, setPlayer] = useState<Player | null>(initial.answeredBy);
  const [announcePreparation, setAnnouncePreparation] = useState(false);
  const [pollRound, setPollRound] = useState(0);
  const [pollStopped, setPollStopped] = useState(false);
  const [choice, setChoice] = useState<string>();
  const [savedAnswer, setSavedAnswer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [closed, setClosed] = useState(false);
  // A note typed before hydration would stay on screen but could not be saved.
  const hydrated = useHydrated();
  const heading = useRef<HTMLHeadingElement>(null);
  const queuedPlayer = useRef<Player | null>(null);
  const previousStatus = useRef(initial.status);
  const request = useRef<AbortController | null>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = quiz.status === 'pending' && !closed;
  const questionId = quiz.question?.id;

  useEffect(() => {
    if (closed || questionId || quiz.status === 'complete' ||
      (quiz.status === 'unavailable' && previousStatus.current !== quiz.status)) heading.current?.focus();
    previousStatus.current = quiz.status;
  }, [closed, questionId, quiz.status]);

  useEffect(() => () => {
    request.current?.abort();
    if (advance.current) clearTimeout(advance.current);
  }, []);

  useEffect(() => {
    if (!pending) return;
    setAnnouncePreparation(true);
    let timer: ReturnType<typeof setTimeout>;
    let active: AbortController | undefined;
    let attempts = 0;
    const stop = () => {
      clearTimeout(timer);
      active?.abort();
      active = undefined;
    };
    const schedule = () => {
      if (document.hidden) return;
      if (attempts >= POLL_LIMIT) {
        setPollStopped(true);
        return;
      }
      timer = setTimeout(async () => {
        const controller = new AbortController();
        active = controller;
        attempts += 1;
        try {
          const next = await withQuizTimeout(controller.signal, 5000, signal => loadQuiz(url, signal));
          if (controller.signal.aborted) return;
          if (next.status !== 'pending') {
            setQuiz(next);
            return;
          }
        } catch (failure) {
          if (controller.signal.aborted) return;
          if (failure instanceof QuizPageClosed) {
            setClosed(true);
            return;
          }
        }
        schedule();
      }, 1000);
    };
    const onVisibility = () => {
      stop();
      schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);
    schedule();
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pending, pollRound, url]);

  async function save(action: Action) {
    if (request.current || advance.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    if (action.action === 'answer') setChoice(action.choice);
    try {
      const { next, status, refreshed } = await withQuizTimeout(controller.signal, 10000, async signal => {
        const response = await fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action), signal,
        });
        checkQuizAccess(response);
        const { questionnaire, code } = await response.json() as { questionnaire?: QuizResponse; code?: string };
        if (code === 'quiz-state-changed') {
          return { next: await loadQuiz(url, signal), status: response.status, refreshed: true };
        }
        return { next: response.ok ? questionnaire : undefined, status: response.status, refreshed: false };
      });
      if (controller.signal.aborted) return;
      if (!next || next.version !== 3) {
        if (action.action === 'note' && status === 400) {
          setError('לא הצלחנו לשמור את ההערה. כתבו עד 500 תווים בעברית או באנגלית, בלי קישורים.');
          return;
        }
        throw new Error();
      }
      if (refreshed) {
        setQuiz(next);
        if (next.answeredBy) setPlayer(next.answeredBy);
        if (action.action === 'answer' && next.question?.id === action.node) {
          setError('המשחק התעדכן. אפשר לנסות לשמור שוב את הבחירה.');
        } else {
          setChoice(undefined);
          setError(action.action === 'note' && !next.note && next.status === 'complete'
            ? 'המשחק התעדכן. אפשר לנסות לשמור שוב את ההערה.' : '');
        }
        return;
      }
      setError('');
      if (action.action === 'answer' && next.answered > quiz.answered && next.status !== 'unavailable') {
        setSavedAnswer(true);
        advance.current = setTimeout(() => {
          advance.current = null;
          setQuiz(next);
          setChoice(undefined);
          setSavedAnswer(false);
        }, SAVE_PAUSE);
      } else {
        setQuiz(next);
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof QuizPageClosed) {
        setClosed(true);
        return;
      }
      setError(action.action === 'note' ? 'לא הצלחנו לשמור את ההערה. אפשר לנסות שוב.'
        : action.action === 'player' ? 'לא הצלחנו להתחיל את המשחק. אפשר לנסות שוב.'
        : 'לא הצלחנו לשמור את התשובה. הבחירה עדיין מסומנת.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      request.current = null;
    }
  }

  const startQueuedPlayer = useEffectEvent(() => {
    const selected = queuedPlayer.current;
    queuedPlayer.current = null;
    if (selected && !closed && !quiz.answeredBy) void save({ action: 'player', answeredBy: selected });
  });
  useEffect(() => {
    if (quiz.status === 'ready') startQueuedPlayer();
  }, [quiz.status]);

  function pickPlayer(selected: Player) {
    if (request.current || (!pending && error)) return;
    setPlayer(selected);
    if (pending) queuedPlayer.current = selected;
    else void save({ action: 'player', answeredBy: selected });
  }

  function answer(id: string) {
    if (questionId && quiz.receipt) void save({ action: 'answer', receipt: quiz.receipt, node: questionId, choice: id });
  }

  function saveNote(event: FormEvent) {
    event.preventDefault();
    if (quiz.receipt && note.trim()) void save({ action: 'note', receipt: quiz.receipt, note });
  }

  const unavailable = quiz.status === 'unavailable';
  const scene = closed || unavailable ? 'exit' : quiz.status === 'complete' ? 'finish' : quiz.question ? 'question' : 'intro';
  const actionStatus = savedAnswer ? 'נשמר!' : busy
    ? scene === 'question' ? 'שומרים את התשובה…' : scene === 'finish' ? 'שומרים את ההערה…' : 'פותחים את המשחק…'
    : quiz.note ? 'ההערה נשמרה' : '';
  const preparationStatus = pending ? (pollStopped ? 'השאלות עדיין לא מוכנות.' : 'מכינים את השאלות…')
    : initial.status === 'pending' && !closed && !unavailable ? 'השאלות מוכנות.' : '';
  const options = quiz.question?.choices.filter(option => option.id !== 'unsure') ?? [];
  const unsure = quiz.question?.choices.find(option => option.id === 'unsure');
  const tilesLocked = !!choice || busy;
  const playerLocked = busy || (!pending && !!error);

  return (
    <section className={styles.stage} data-scene={scene} aria-labelledby="quiz-title">
      <p role="status" id="quiz-preparation" aria-label="הכנת המשחק" className="sr-only">
        {announcePreparation ? preparationStatus : ''}
      </p>
      <p role="status" aria-label="מצב המשחק" className="sr-only">{actionStatus}</p>
      {scene === 'exit' && <div className={styles.exit}>
        <Heading className={styles.title} id="quiz-title" ref={heading} tabIndex={-1}>
          {closed ? 'צריך לפתוח את המשחק מחדש' : 'המשחק לא זמין כרגע'}
        </Heading>
        <p>{closed ? 'אפשר לחזור לדף האישי ולפתוח משם את המשחק.' : 'השיעור שלכם מאושר.'}</p>
        <PersonalPage />
      </div>}
      {scene === 'intro' && <>
        <div className={styles.hero}>
          <div className={styles.heroMarks} aria-hidden="true">
            <Star size={30} /><Star size={55} /><Star size={22} />
          </div>
          <Heading className={styles.title} id="quiz-title">
            משחק קצר לפני השיעור: <span><bdi>{quiz.total}</bdi> שאלות</span>
          </Heading>
          <p>התשובות יעזרו לנו להכין את השיעור. אין ציון.</p>
        </div>
        <div role="radiogroup" aria-labelledby="quiz-player-label" aria-describedby={pending ? 'quiz-preparation' : undefined} className={styles.playerPicker}>
          <p id="quiz-player-label">מי משחק?</p>
          <div className={styles.players} onKeyDown={moveBetweenTiles}>
            {players.map(({ id, label, Icon }) => (
              <button type="button" role="radio" className={styles.player} key={id} aria-checked={player === id}
                tabIndex={(player ?? players[0].id) === id ? 0 : -1}
                aria-disabled={playerLocked} onClick={() => pickPlayer(id)}>
                <Icon className={styles.playerIcon} aria-hidden="true" strokeWidth={1.7} />
                <span>{label}</span>
                {player === id && (pending || busy) && (
                  pollStopped ? <span className={styles.playerQueued} aria-hidden="true"><Check size={18} /></span>
                    : <LoaderCircle aria-hidden="true" className={`${styles.playerQueued} ${styles.spinner}`} size={18} />
                )}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.introFeedback}>
          <p aria-hidden="true">{preparationStatus || actionStatus}</p>
          {pending && (pollStopped || pollRound > 0) && <div className={styles.noteActions}>
            <Button type="button" aria-disabled={!pollStopped} onClick={() => {
              if (!pollStopped) return;
              setPollStopped(false);
              setPollRound(round => round + 1);
            }}>לנסות שוב</Button>
            <PersonalPage button />
          </div>}
          {error && player && <div className={styles.recovery}>
            <p role="alert">{error}</p>
            <Button type="button" variant="outline" aria-disabled={busy}
              onClick={() => void save({ action: 'player', answeredBy: player })}>לנסות שוב</Button>
          </div>}
        </div>
      </>}
      {scene === 'question' && quiz.question && <>
        <div className={styles.track}>
          <Stars count={quiz.answered + Number(savedAnswer)} total={quiz.total} collecting={savedAnswer} />
          <span aria-hidden="true" className={styles.feedback}>{savedAnswer && <Check size={18} />}{actionStatus}</span>
        </div>
        <div key={quiz.question.id} className={styles.question}>
          <Heading className={styles.questionTitle} id="quiz-title" dir="rtl" ref={heading} tabIndex={-1}>
            <QuizText text={quiz.question.prompt} />
          </Heading>
          {/* Answers are radios. Arrow keys only move focus: Enter, Space or a tap saves, and a saved answer is final. */}
          <div role="radiogroup" aria-labelledby="quiz-title" className={styles.answerGroup} data-choosing={!!choice} onKeyDown={moveBetweenTiles}>
            <div className={styles.tiles} data-tile-grid="" data-compact={compactQuizTiles(options.map(option => option.text))}>
              {options.map((option, index) => (
                <button type="button" role="radio" className={styles.tile} key={option.id} data-position={index}
                  tabIndex={(choice ?? options[0]?.id) === option.id ? 0 : -1}
                  aria-disabled={tilesLocked} aria-checked={choice === option.id} data-selected={choice === option.id}
                  onClick={() => { if (!tilesLocked) answer(option.id); }}>
                  <span className={styles.marker} aria-hidden="true" />
                  <span className={styles.tileText}><QuizText text={option.text} /></span>
                </button>
              ))}
            </div>
            {unsure && <button type="button" role="radio" className={styles.unsure} aria-disabled={tilesLocked}
              tabIndex={choice === unsure.id ? 0 : -1} aria-checked={choice === unsure.id} data-selected={choice === unsure.id}
              onClick={() => { if (!tilesLocked) answer(unsure.id); }}><QuizText text={unsure.text} /></button>}
          </div>
          {error && choice && <div className={styles.recovery}>
            <p role="alert">{error}</p>
            <Button type="button" variant="outline" aria-disabled={busy} onClick={() => answer(choice)}>לנסות שוב</Button>
          </div>}
        </div>
      </>}
      {scene === 'finish' && <>
        <div className={styles.finish}>
          <Stars count={quiz.answered} total={quiz.total} />
          <Heading className={styles.title} id="quiz-title" ref={heading} tabIndex={-1}>סיימתם את המשחק!</Heading>
          <p>התשובות שמורות. ניעזר בהן כדי להכין את השיעור.</p>
        </div>
        {quiz.note ? (
          <div className={styles.note}>
            <p className={styles.feedback} aria-hidden="true"><Check size={18} /> ההערה נשמרה</p>
            <p className="wrap-anywhere whitespace-pre-wrap" dir="auto">{quiz.note}</p>
            <PersonalPage />
          </div>
        ) : (
          <form className={styles.note} onSubmit={saveNote}>
            <label htmlFor="quiz-note">יש עוד משהו שכדאי שנדע?</label>
            <textarea id="quiz-note" className={fieldClass} dir="auto" rows={3} maxLength={NOTE_LIMIT}
              value={note} onChange={event => setNote(event.target.value)} aria-describedby="quiz-note-help" readOnly={busy || !hydrated} />
            <div className={styles.noteHint} id="quiz-note-help">
              <span>לא חובה</span>
              {note.length >= 450 && <bdi dir="ltr">{note.length}/{NOTE_LIMIT}</bdi>}
            </div>
            <HydrationNotice locked={!hydrated} />
            {error && <p role="alert">{error}</p>}
            <div className={styles.noteActions}>
              <Button type="submit" variant={note.trim() ? 'default' : 'outline'} aria-disabled={busy || !note.trim()}>
                {error ? 'לנסות שוב' : busy ? 'שומרים את ההערה…' : 'שמירת ההערה'}
              </Button>
              <Button asChild variant="outline"><a href={PERSONAL_PAGE}>לדלג לדף האישי</a></Button>
            </div>
          </form>
        )}
      </>}
    </section>
  );
}
