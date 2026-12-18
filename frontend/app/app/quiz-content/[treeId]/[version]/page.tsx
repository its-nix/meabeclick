import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { QuizText } from '@/components/quiz-text';
import { QuizSignal, quizLevelLabel, quizMistakeNote } from '@/components/quiz-signals';
import { STATUS_LABEL } from '../../../../../../src/lib/plan-status';
import type { Pool, Tree } from '../../../../../../src/lib/server/quiz/types';
import { staffPanel } from '../../../dashboard/staff-ui';
import { QuizApprovalAction } from '../../approval-action';
import { approvalLabel, quizData, QuizReviewLayout, reviewLink, type QuizReview } from '../../review';

export const metadata: Metadata = { title: 'בדיקת גרסת משחק', robots: { index: false, follow: false } };

const headings = 'mb-3 text-xl font-bold';
const intakeLabels: Record<Pool['questions'][number]['intakeDependencies'][number], string> = {
  grade: 'כיתה', bagrutUnits: 'יחידות לימוד לבגרות', schoolTopics: 'נושאים שנלמדים בבית הספר',
  difficulties: 'נושאים שקשה בהם', goals: 'מטרות השיעורים', upcomingExamDate: 'תאריך מבחן קרוב',
  upcomingExamNote: 'הערה על המבחן', materialLinks: 'קישורים לחומרי לימוד',
};

function RuleCount({ min, max }: { min?: number; max?: number }) {
  if (max === 0) return 'אף פעם';
  if (min !== undefined && min === max) return min === 1 ? 'פעם אחת בדיוק' : <>בדיוק <bdi>{min}</bdi> פעמים</>;
  return <>
    {min === 1 ? 'לפחות פעם אחת' : min !== undefined && <>לפחות <bdi>{min}</bdi> פעמים</>}
    {min !== undefined && max !== undefined && ' '}
    {max !== undefined && (max === 1 ? 'עד פעם אחת' : <>עד <bdi>{max}</bdi> פעמים</>)}
  </>;
}

function TreeReview({ tree, curriculum }: { tree: Tree; curriculum: QuizReview['curriculum'] }) {
  const nodes = Object.entries(tree.nodes);
  const numbers = new Map(nodes.map(([id], index) => [id, index + 1]));
  const skill = (key: string) => {
    const titles = [...new Set(curriculum.map(template => template.skills[key]).filter(Boolean))];
    if (!curriculum.length) return key;
    return titles.length === 1 ? titles[0] : curriculum.map(template => `${template.skills[key] ?? key} (${template.track})`).join(' / ');
  };
  const destination = (next: string | null) => next === null ? 'סיום המשחק' : (
    <a className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary underline underline-offset-4 sm:min-h-8" href={`#question-${numbers.get(next)}`}>
      שאלה <bdi>{numbers.get(next)}</bdi>
    </a>
  );
  return <>
    <section className={staffPanel} id="entry">
      <h2 className={headings}>איפה מתחילים</h2>
      <p>כיתות מתאימות: {tree.grades.join(', ')}</p>
      <p>מסלולי לימוד: {curriculum.map(template => template.track).join(', ')}</p>
      <p>כניסה למשחק של חמש שאלות · {destination(tree.start)}</p>
      <h3 className="mt-4 font-bold">כניסה למשחק של שלוש שאלות</h3>
      <p className="text-sm text-muted-foreground">בוחרים כניסה לפי כל התנאים בשורה. אם אין תיעוד קודם למיומנות, היא מסווגת כ״לא נבדק״.</p>
      <ul className="mt-2 grid gap-2">
        {Object.entries(tree.entryNodes).map(([id, entry]) => <li className="rounded-lg border border-border px-3 py-1" key={id}>
          {destination(id)}
          <ul className="mb-2 list-disc ps-5 text-sm">
            {entry.select.map(({ skillRef, statusIn }) => <li key={skillRef}>{skill(skillRef)} במצב {statusIn.map(status => STATUS_LABEL[status]).join(' או ')}</li>)}
          </ul>
        </li>)}
      </ul>
    </section>
    <section id="questions" aria-labelledby="questions-title" className="grid gap-3">
      <header>
        <h2 id="questions-title" className="text-xl font-bold">שאלות ומסלולים</h2>
        <p className="text-sm text-muted-foreground">{quizMistakeNote}</p>
      </header>
      <ol className="grid gap-3">
        {nodes.map(([id, node]) => <li className={`${staffPanel} scroll-mt-4`} id={`question-${numbers.get(id)}`} key={id}>
          <p className="text-sm font-semibold text-muted-foreground">שאלה <bdi>{numbers.get(id)}</bdi> · <bdi>{id}</bdi> · {skill(node.skillRef)}</p>
          <h3 className="mt-1 mb-2 text-lg font-bold" dir="rtl"><QuizText text={node.prompt} /></h3>
          <ul className="divide-y divide-border">
            {node.options.map(option => <li className="grid items-center gap-x-4 py-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" key={option.id}>
              <span className="wrap-anywhere font-semibold"><QuizText text={option.text} /></span>
              <span className={option.signal === 'correct' ? 'text-sm font-bold text-primary' : 'wrap-anywhere text-sm text-muted-foreground'}>
                <QuizSignal signal={option.signal} />
              </span>
              <span className="text-sm">{destination(option.next)}</span>
            </li>)}
            <li className="flex flex-wrap items-center justify-between gap-x-4 py-1 text-sm"><span>לא יודע/ת</span>{destination(node.unsure.next)}</li>
          </ul>
        </li>)}
      </ol>
    </section>
    <section id="starting-points" aria-labelledby="starting-points-title" className="grid gap-3">
      <h2 id="starting-points-title" className="text-xl font-bold">נקודות פתיחה לשיעור</h2>
      <p className="rounded-lg bg-card px-3 py-2 text-sm text-muted-foreground">נקודת הפתיחה נבחרת לפי שלוש התשובות האחרונות. כל התנאים של נקודת הפתיחה צריכים להתקיים.</p>
      <ol className="grid items-start gap-3 sm:grid-cols-2">
        {tree.outcomes.map(outcome => <li key={outcome.id} className={staffPanel}>
          <p className="text-sm text-muted-foreground">{quizLevelLabel[outcome.level]} · <bdi>{outcome.id}</bdi></p>
          <h3 className="mt-1 font-bold"><QuizText text={outcome.label} /></h3>
          <p className="mt-3 font-semibold">תנאים לבחירה</p>
          <ul className="list-disc ps-5 text-sm">
            {outcome.when.map(({ skillRef, signal, min, max }) => <li key={`${skillRef}/${signal}`}>
              {skill(skillRef)} · <QuizSignal signal={signal} /> · <RuleCount min={min} max={max} />
            </li>)}
          </ul>
          <p className="mt-2 text-sm"><strong>מוקד לשיעור</strong> · {outcome.lessonFocus.map(skill).join(', ')}</p>
        </li>)}
      </ol>
    </section>
  </>;
}

function PoolReview({ pool }: { pool: Pool }) {
  return <section id="questions" aria-labelledby="pool-title" className="grid gap-3">
    <div className={staffPanel}>
      <h2 id="pool-title" className={headings}>סדר השאלות וכללי דילוג</h2>
      <p>מדלגים על שאלה אם לפחות אחד מהפרטים שמופיעים לידה כבר נמסר בהזמנה. משחק מלא לוקח את חמש השאלות הראשונות שנשארו, ומשחק קצר את שלוש הראשונות.</p>
      <p className="mt-2">כל בחירה, כולל ״{pool.unsure.text}״, מובילה לשאלה הבאה במשחק.</p>
    </div>
    <ol className="grid gap-3">
      {pool.questions.map((question, index) => <li className={staffPanel} key={question.id}>
        <p className="text-sm font-semibold text-muted-foreground">שאלה <bdi>{index + 1}</bdi> · <bdi>{question.id}</bdi></p>
        <h3 className="mt-1 text-lg font-bold" dir="rtl"><QuizText text={question.prompt} /></h3>
        <ul className="mt-2 grid list-disc gap-1 ps-5 sm:grid-cols-2">
          {question.choices.map(choice => <li className="wrap-anywhere" key={choice.id}><QuizText text={choice.text} /></li>)}
        </ul>
        <p className="mt-3 border-t border-border pt-2 text-sm">{question.intakeDependencies.length
          ? <>מדלגים אם כבר נמסר אחד מהפרטים: {question.intakeDependencies.map(field => intakeLabels[field]).join(', ')}.</>
          : 'השאלה תמיד יכולה להיכלל במשחק.'}</p>
      </li>)}
    </ol>
  </section>;
}

export default async function QuizVersionPage({ params }: { params: Promise<{ treeId: string; version: string }> }) {
  const { treeId, version: rawVersion } = await params;
  const version = Number(rawVersion);
  if (!/^[a-z][a-z0-9-]*$/.test(treeId) || !/^[1-9][0-9]*$/.test(rawVersion) || !Number.isSafeInteger(version)) notFound();
  const review = await quizData<QuizReview>(`/api/quiz-tree-approvals/${encodeURIComponent(treeId)}/${version}`, true);
  const { content, hash, validationError, approval, state } = review;
  const tree = content && 'nodes' in content ? content : null;
  const approvalHash = approval?.content_hash;
  const action = !review.canDecide ? null : state === 'approved' && approvalHash ? { action: 'revoke' as const, hash: approvalHash }
    : state === 'unapproved' && hash && !validationError ? { action: 'approve' as const, hash } : null;
  const topicTitle = [...new Set(review.curriculum.flatMap(template => template.topics))].join(' · ');
  const title = treeId === 'generic' ? 'מאגר השאלות הכללי' : topicTitle || 'בדיקת גרסת משחק';
  return <QuizReviewLayout back={review.canDecide ? { href: '/app/quiz-content', label: 'חזרה לגרסאות המשחק' } : { href: '/app/library/games', label: 'חזרה לכל המשחקים' }} title={title} description={<><bdi dir="ltr">{treeId}</bdi> · גרסה <bdi>{version}</bdi></>}>
    <section className={staffPanel}>
      <h2 className={headings}>{approvalLabel[state]}</h2>
      {validationError && <p className="mb-3 wrap-anywhere text-destructive">הגרסה לא זמינה. <bdi>{validationError}</bdi></p>}
      {hash && <div>
        <p className="text-sm font-semibold">טביעת האצבע של הקובץ</p>
        <code dir="ltr" className="block wrap-anywhere rounded-md bg-muted px-2 py-1 text-sm">{hash}</code>
      </div>}
      {approvalHash && approvalHash !== hash && <div className="mt-2">
        <p className="text-sm font-semibold">טביעת האצבע שנשמרה באישור</p>
        <code dir="ltr" className="block wrap-anywhere rounded-md bg-muted px-2 py-1 text-sm">{approvalHash}</code>
      </div>}
      {content && <nav aria-label="חלקי הגרסה" className="mt-3 flex flex-wrap gap-x-4 text-sm">
        {tree && <a className={reviewLink} href="#entry">כללי כניסה</a>}
        <a className={reviewLink} href="#questions">שאלות</a>
        {tree && <a className={reviewLink} href="#starting-points">נקודות פתיחה</a>}
        {action && <a className={reviewLink} href="#approval">החלטה על הגרסה</a>}
      </nav>}
    </section>
    {tree && <TreeReview tree={tree} curriculum={review.curriculum} />}
    {content && 'questions' in content && <PoolReview pool={content} />}
    {action && <section className={staffPanel} id="approval">
      <h2 className={headings}>החלטה על גרסה <bdi>{version}</bdi></h2>
      <QuizApprovalAction key={`${state}:${action.hash}`} id={treeId} version={version} {...action} />
    </section>}
    {state === 'revoked' && <p className={staffPanel}>האישור בוטל ואי אפשר לאשר את הגרסה שוב. משפחות שכבר התחילו ימשיכו באותה גרסה.</p>}
  </QuizReviewLayout>;
}
