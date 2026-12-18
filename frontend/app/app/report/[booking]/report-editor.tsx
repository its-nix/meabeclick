'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import { HydrationNotice } from '@/components/hydration-notice';
import { Button } from '@/components/ui/button';
import { STATUS_LABEL, STATUSES, type SkillStatus } from '../../../../../src/lib/plan-status';
import type { DeliveryIntent, ReportableLesson, ReportResponse, ReportSkill } from '../../../../../src/lib/report-frontend';
import { skillsForMode, skillsForTopic, topicsFor, type CoverageMode, type Topic } from '../../../../../src/routes/app/report/[booking]/coverage-skills';
import { QUICK_ASSESSMENT, QUICK_LABEL } from '../../../../../src/routes/app/report/[booking]/quick-assessment';
import { fmtDate, fmtTime } from '../../../../../src/routes/app/report/[booking]/report-time';
import { fieldClass } from '../../../booking/booking-shell';
import { staffPanel as cardClass } from '../../dashboard/staff-ui';
import { safeHttpsUrl } from "@/lib/safe-url";

type Assessment = SkillStatus | '';
type TopicDraft = Topic & { key: string };

async function saveReport(body: object): Promise<ReportResponse> {
  const response = await fetch('/api/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result: ReportResponse = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'לא הצלחנו לשמור את הדיווח. אפשר לנסות שוב.');
  return result;
}

function SkillAssessment({ skill, checked, value, disabled, toggle, onChange }: {
  skill: ReportSkill;
  checked: boolean;
  value: Assessment;
  disabled: boolean;
  toggle: () => void;
  onChange: (value: Assessment) => void;
}) {
  return (
    <div className="grid gap-2 border-b border-border py-3 last:border-b-0">
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 shrink-0" checked={checked} disabled={disabled} onChange={toggle} aria-label={`נלמד בשיעור: ${skill.title}`} />
        <span className="min-w-0">
          <bdi className="block font-semibold">{skill.title}</bdi>
          <span className="text-sm text-muted-foreground">{skill.topic} · {skill.branch}</span>
        </span>
      </label>
      <div className="flex flex-wrap gap-2" role="group" aria-label={`הבנה בשיעור: ${skill.title}`}>
        {(Object.keys(QUICK_ASSESSMENT) as (keyof typeof QUICK_ASSESSMENT)[]).map(choice => {
          const status = QUICK_ASSESSMENT[choice];
          return (
            <Button key={status} type="button" variant={value === status ? 'secondary' : 'outline'} aria-pressed={value === status}
              disabled={disabled} onClick={() => onChange(value === status ? '' : status)}>
              {value === status && <span aria-hidden="true">✓</span>}{QUICK_LABEL[choice]}
            </Button>
          );
        })}
      </div>
      <select className={fieldClass} value={value} disabled={disabled} onChange={event => onChange(event.currentTarget.value as Assessment)} aria-label={`הערכת הבנה עבור ${skill.title}`}>
        <option value="">הערכת הבנה (לא חובה)</option>
        {STATUSES.map(status => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
      </select>
      {skill.draft && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-2 text-sm">
          <span>הצעה לפי תרגול <strong>{STATUS_LABEL[skill.draft.status]}</strong> · {skill.draft.why}</span>
          <Button type="button" variant="ghost" disabled={disabled} onClick={() => { if (skill.draft) onChange(skill.draft.status); }}>אימוץ ההצעה</Button>
        </div>
      )}
    </div>
  );
}

export function ReportEditor({ data, returnTo }: { data: ReportableLesson; returnTo: string }) {
  const prior = data.coverageHistory.at(-1)?.coverage;
  const pinned = prior?.source === 'native' ? prior.bundle : null;
  const initialMode = pinned ? 'saved' : prior ? 'manual' : data.defaultMode;
  const initialSkills = data.legacySkillChecklist ? [] : data.coveredSkillIds;
  const coverageDrafts = useRef(new Map<CoverageMode, { topics: TopicDraft[]; skills: number[] }>());
  const skillOverrides = useRef(new Map<number, boolean>());
  const workPending = useRef(false);
  const nextTopic = useRef(0);
  const [mode, setMode] = useState<CoverageMode>(initialMode);
  const [topics, setTopics] = useState(() => topicsFor(initialMode, prior, data.nativeSource?.objectives).map((topic, index) => ({ ...topic, key: `initial-${index}` })));
  const [checked, setChecked] = useState(initialSkills);
  const [confirmed, setConfirmed] = useState(false);
  const [checklistConfirmed, setChecklistConfirmed] = useState(false);
  const [note, setNote] = useState(data.report?.note ?? '');
  const [assessment, setAssessment] = useState<Record<number, Assessment>>({});
  const [selection, setSelection] = useState(data.delivery?.intent?.materialIds ?? []);
  const [diagnostics, setDiagnostics] = useState(data.delivery?.diagnosticObjectiveIds ?? []);
  const [intent, setIntent] = useState<DeliveryIntent | null>(data.delivery?.intent ?? null);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const skillTitle = new Map([...data.suggested, ...data.rest].map(skill => [skill.id, skill.title]));
  const objectiveSkills = mode === 'saved' ? data.savedObjectiveSkills : data.objectiveSkills;
  // The server-rendered form stays locked until hydration so nothing typed early is erased or submitted natively.
  const hydrated = useHydrated();
  const busy = saving || retrying || !hydrated;
  const canSubmit = !busy &&
    (!data.requiresCoverage || !!mode) &&
    (!data.legacySkillChecklist || checklistConfirmed) &&
    (mode !== 'current' || confirmed) &&
    (!mode || topics.every(topic => topic.title.trim() && topic.covered !== ''));
  const delivery = data.delivery;
  const practiceReview = delivery?.practiceReview;
  const coveredObjectives = topics.flatMap(topic => topic.objectiveId && topic.covered === true ? [topic.objectiveId] : []);
  const nativeCoverage = mode === 'current' || mode === 'saved';
  const diagnosticOptions = nativeCoverage
    ? topics.flatMap(topic => topic.objectiveId && topic.covered === false ? [{ id: topic.objectiveId, title: topic.title }] : [])
    : [];
  const diagnosticObjectiveIds = diagnostics.filter(id => diagnosticOptions.some(topic => topic.id === id));
  const coverageAvailable = nativeCoverage && (coveredObjectives.length > 0 || diagnosticObjectiveIds.length > 0);
  const coverageMismatch = delivery?.materials.some(material => selection.includes(material.materialId) &&
    (diagnosticObjectiveIds.length > 0 || !material.objectiveIds || material.objectiveIds.some(id => !coveredObjectives.includes(id))));
  const selectionChanged = !!intent && !!delivery && (
    !coverageAvailable ||
    JSON.stringify([...coveredObjectives].sort()) !== JSON.stringify(delivery.coveredObjectiveIds) ||
    JSON.stringify([...diagnosticObjectiveIds].sort()) !== JSON.stringify(delivery.diagnosticObjectiveIds) ||
    selection.length !== intent.materialIds.length ||
    selection.some(id => !intent.materialIds.includes(id))
  );
  const showRetry = !practiceReview && intent && (intent.status === 'failed' || intent.status === 'pending' || (intent.status === 'disabled' && delivery?.enabled));
  const filtered = search.trim() ? data.rest.filter(skill => skill.title.includes(search.trim())) : [];

  function changeMode(next: CoverageMode) {
    coverageDrafts.current.set(mode, { topics, skills: checked });
    setMode(next);
    setConfirmed(false);
    setChecklistConfirmed(false);
    const draft = coverageDrafts.current.get(next);
    setTopics(draft?.topics ?? topicsFor(next, prior, data.nativeSource?.objectives).map((topic, index) => ({ ...topic, key: `${next}-${index}` })));
    setChecked(draft?.skills ?? skillsForMode(next, data.report ? initialSkills : [],
      prior?.source === 'native' ? prior.topics : [], data.savedObjectiveSkills, data.objectiveSkills, skillOverrides.current));
  }

  function changeTopic(index: number, update: Partial<Topic>) {
    const topic = { ...topics[index], ...update };
    const next = topics.map((item, i) => i === index ? topic : item);
    setTopics(next);
    if ('covered' in update) setChecked(current => skillsForTopic(topic, next, objectiveSkills, skillTitle, current));
  }

  function toggleSkill(id: number) {
    const isSelected = checked.includes(id);
    skillOverrides.current.set(id, !isSelected);
    setChecked(isSelected ? checked.filter(item => item !== id) : [...checked, id]);
  }

  function skillRow(skill: ReportSkill) {
    return <SkillAssessment key={skill.id} skill={skill} checked={checked.includes(skill.id)} value={assessment[skill.id] ?? ''} disabled={busy}
      toggle={() => toggleSkill(skill.id)} onChange={value => setAssessment(current => ({ ...current, [skill.id]: value }))} />;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || workPending.current) return;
    workPending.current = true;
    setSaving(true);
    setError('');
    try {
      const coveredTopics = topics.map(({ key: _key, ...topic }) => topic);
      const result = await saveReport({
        bookingId: data.booking.id,
        expectedFiling: data.expectedFiling,
        coverage: mode === 'manual' ? { source: 'manual', topics: coveredTopics } : mode ? {
          source: 'native',
          selection: mode,
          token: mode === 'saved' ? pinned?.token : data.nativeSource?.token,
          expectedObjectiveSkills: mode === 'current' ? data.objectiveSkills : undefined,
          confirmed,
          topics: coveredTopics,
        } : undefined,
        note: note.trim() || null,
        coveredSkillIds: data.planId === null ? undefined : checked.filter(id => skillTitle.has(id)),
        delivery: delivery ? {
          materialIds: coverageAvailable ? selection : [],
          binding: delivery.binding,
          homeworkToken: delivery.homeworkApproval?.token,
          diagnosticObjectiveIds,
        } : undefined,
        entries: Object.entries(assessment).filter(([, status]) => status).map(([id, status]) => ({ nodeId: Number(id), status })),
      });
      if (result.delivery?.status === 'failed' || result.delivery?.status === 'pending') {
        location.reload();
      } else if (result.planTarget) {
        const query = new URLSearchParams({ subject: result.planTarget.subject, filter: 'changed', returnTo });
        location.assign(`/app/plan/${encodeURIComponent(result.planTarget.code)}?${query}`);
      } else {
        location.assign('/app/dashboard');
      }
      return;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'לא הצלחנו לשמור את הדיווח. אפשר לנסות שוב.');
    }
    setSaving(false);
    workPending.current = false;
  }

  async function retryDelivery() {
    if (!intent || busy || selectionChanged || workPending.current) return;
    workPending.current = true;
    setRetrying(true);
    setError('');
    try {
      const result = await saveReport({ bookingId: data.booking.id, retryDelivery: true, revision: intent.revision });
      if (result.delivery?.lastError === 'practice_review_required') location.reload();
      else setIntent(result.delivery ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'לא הצלחנו למסור את התרגול. אפשר לנסות שוב.');
    } finally {
      setRetrying(false);
      workPending.current = false;
    }
  }

  async function approvePractice() {
    if (!practiceReview || !intent || busy || selectionChanged || workPending.current) return;
    workPending.current = true;
    setRetrying(true);
    setError('');
    try {
      const { releaseId, token, homeworkToken } = practiceReview;
      await saveReport({
        bookingId: data.booking.id,
        approvePractice: { releaseId, token, homeworkToken, revision: intent.revision },
      });
      location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'לא הצלחנו לאשר את התרגול. אפשר לנסות שוב.');
    } finally {
      setRetrying(false);
      workPending.current = false;
    }
  }

  return (
    <form className="grid gap-5" onSubmit={submit}>
      <HydrationNotice locked={!hydrated} />
      {error && <p className="rounded-xl border border-destructive p-4 font-semibold text-destructive" role="alert">{error}</p>}

      <fieldset className={`grid min-w-0 gap-3 ${cardClass}`}>
        <legend className="px-1 text-lg font-bold">נושאים שנלמדו</legend>
        <label className="grid gap-1 font-semibold">
          חומר השיעור
          <select value={mode} onChange={event => changeMode(event.currentTarget.value as CoverageMode)} disabled={busy} className={fieldClass}>
            <option value="" disabled={data.requiresCoverage}>{data.requiresCoverage ? 'בחרו חומר לשיעור' : 'דיווח ללא פירוט נושאים'}</option>
            <option value="manual">דיווח נושאים ידני</option>
            {pinned && <option value="saved">גרסת המצגת שנשמרה בדיווח</option>}
            {data.nativeSource && data.nativeSource.token !== pinned?.token && <option value="current">הגרסה הנוכחית של המצגת ב־Drive</option>}
          </select>
        </label>
        {data.nativeUnavailable && <p className="rounded-lg bg-muted p-3 text-sm">לא הצלחנו לבדוק עכשיו את הגרסה הנוכחית של המצגת ב־Drive. אפשר לדווח נושאים ידנית.</p>}
        {mode === 'current' && data.nativeSource && (
          <div className="rounded-xl bg-muted p-3">
            <p><a className="font-semibold text-primary underline" href={safeHttpsUrl(data.nativeSource.url)} target="_blank" rel="noreferrer"><bdi>{data.nativeSource.slides.name}</bdi></a> · גרסה <bdi>{data.nativeSource.slides.version}</bdi></p>
            <p className="text-sm text-muted-foreground">{fmtDate(data.nativeSource.slides.modifiedAt)} · <bdi>{fmtTime(data.nativeSource.slides.modifiedAt)}</bdi></p>
            <label className="flex min-h-11 items-center gap-2 font-semibold">
              <input type="checkbox" className="size-5 shrink-0" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} /> לימדתי מהגרסה הזו של המצגת
            </label>
            <p className="text-sm text-muted-foreground">אפשר לעדכן אילו נושאים נלמדו ולהוסיף נושאים שעלו בשיעור.</p>
          </div>
        )}
        {mode === 'saved' && pinned && <p className="text-sm"><bdi>{pinned.slides.name}</bdi> · גרסה <bdi>{pinned.slides.version}</bdi></p>}
        {mode && (
          <>
            {topics.map((topic, index) => {
              const mapped = topic.objectiveId && objectiveSkills[topic.objectiveId];
              return (
                <div key={topic.key} className="coverage-topic grid gap-2 rounded-xl border border-border p-3">
                  {topic.objectiveId ? (
                    <>
                      <strong><bdi>{topic.title}</bdi></strong>
                      {!!mapped && <p className="mapped-skill text-sm text-muted-foreground">יכולת בתכנית: <bdi>{skillTitle.get(mapped) ?? 'היכולת כבר אינה ברשימת היכולות'}</bdi></p>}
                    </>
                  ) : (
                    <label className="grid gap-1">שם הנושא
                      <input type="text" dir="auto" maxLength={200} value={topic.title} disabled={busy} className={fieldClass} onChange={event => changeTopic(index, { title: event.currentTarget.value })} />
                    </label>
                  )}
                  <label className="grid gap-1">כיסוי הנושא
                    <select value={String(topic.covered)} disabled={busy} className={fieldClass} onChange={event => {
                      const raw = event.currentTarget.value;
                      changeTopic(index, { covered: raw === '' ? '' : raw === 'true' });
                    }}>
                      <option value="">בחרו</option><option value="true">נלמד</option><option value="false">לא נלמד</option>
                    </select>
                  </label>
                  <label className="grid gap-1">הערה פרטית למורה (לא חובה)
                    <textarea rows={2} maxLength={2000} dir="auto" className={fieldClass} value={topic.comment ?? ''} disabled={busy}
                      onChange={event => changeTopic(index, { comment: event.currentTarget.value })} />
                  </label>
                  {!topic.objectiveId && <Button type="button" variant="ghost" className="justify-self-start text-destructive" disabled={busy}
                    onClick={() => setTopics(current => current.filter(item => item.key !== topic.key))}>הסרת נושא</Button>}
                </div>
              );
            })}
            {!topics.length && <p className="text-sm text-muted-foreground">לא נוספו נושאים. הדיווח יישמר בלי נושאים שנלמדו.</p>}
            <Button type="button" variant="outline" className="justify-self-start" disabled={busy || topics.length >= 40}
              onClick={() => {
                const key = `added-${nextTopic.current++}`;
                setTopics(current => [...current, { key, title: '', covered: '', comment: null }]);
              }}>הוספת נושא</Button>
          </>
        )}
        {!!data.coverageHistory.length && (
          <details className="rounded-lg bg-muted p-3">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">דיווחי כיסוי קודמים</summary>
            <ul className="grid gap-3 text-sm">
              {data.coverageHistory.map(filing => (
                <li key={filing.id}>
                  <time dateTime={filing.at}>{fmtDate(filing.at)} · <bdi>{fmtTime(filing.at)}</bdi></time>
                  {filing.coverage.source === 'native' && <> · <bdi>{filing.coverage.bundle.slides.name}</bdi> · גרסה <bdi>{filing.coverage.bundle.slides.version}</bdi></>}
                  {filing.coverage.topics.length ? (
                    <ul className="list-disc ps-5">
                      {filing.coverage.topics.map((topic, index) => <li key={topic.objectiveId ?? index}><bdi>{topic.title}</bdi> · {topic.covered ? 'נלמד' : 'לא נלמד'}{topic.comment && <> · <bdi>{topic.comment}</bdi></>}</li>)}
                    </ul>
                  ) : ' · בלי נושאים שנלמדו'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </fieldset>

      {data.planId === null ? (
        <section className={cardClass}>
          {data.canOpenEnrollmentPlan ? (
            <>אין עדיין תכנית למידה{data.subject ? ` ל${data.subject}` : ''}.{' '}
              <a className="font-semibold text-primary underline" href={`/app/plan/${encodeURIComponent(data.student.code)}${data.subject ? `?subject=${encodeURIComponent(data.subject)}` : ''}`}>יצירת תכנית</a>
            </>
          ) : 'אפשר לדווח על השיעור כאן. עדכון התכנית מתבצע על ידי המורה האחראי/ת לתכנית.'}
        </section>
      ) : (
        <section className={cardClass} aria-labelledby="covered-skills-heading">
          <h2 id="covered-skills-heading" className="text-lg font-bold">מה עברתם בתכנית הלמידה?</h2>
          <p className="mt-1 text-sm text-muted-foreground">סמנו את היכולות שנלמדו בשיעור. אפשר להוסיף הערכת הבנה לכל יכולת.</p>
          <p className="mt-2 text-sm font-semibold" aria-live="polite">יכולות שסומנו כנלמדות: {checked.length}</p>
          {!!data.filedEntries.length && <p className="my-3 rounded-lg bg-muted p-3 text-sm">בדיווח הקודם {data.filedEntries.map(entry => `${entry.title} — ${STATUS_LABEL[entry.status]}`).join(' · ')}</p>}
          {data.legacySkillChecklist && (
            <div className="my-3 rounded-lg bg-muted p-3 text-sm">
              <p>בדיווח המקורי סומנו {data.coveredSkillIds.flatMap(id => skillTitle.get(id) ?? []).join(' · ')}. בחרו את היכולות שנלמדו ואשרו את הבחירה לפני שמירת התיקון.</p>
              <label className="flex min-h-11 items-center gap-2 font-semibold">
                <input type="checkbox" className="size-5 shrink-0" checked={checklistConfirmed} disabled={busy} onChange={event => setChecklistConfirmed(event.currentTarget.checked)} /> בדקתי את בחירת היכולות לתיקון
              </label>
            </div>
          )}
          {data.suggested.length ? data.suggested.map(skillRow) : <p className="my-2 text-sm text-muted-foreground">אין כרגע יכולות מומלצות. חפשו יכולת בתכנית.</p>}
          <Button type="button" variant="ghost" className="mt-2" aria-expanded={searchOpen} onClick={() => setSearchOpen(!searchOpen)}>חפשו יכולת אחרת בתכנית</Button>
          {searchOpen && (
            <div className="mt-2">
              <label className="grid gap-1">חיפוש יכולת בתכנית
                <input className={fieldClass} type="search" dir="auto" value={search} disabled={busy} placeholder="חיפוש יכולת…" onChange={event => setSearch(event.currentTarget.value)} />
              </label>
              {filtered.length ? filtered.map(skillRow) : search.trim() && <p className="mt-2 text-sm text-muted-foreground">לא נמצאה יכולת מתאימה. נסו מילה אחרת מהשם שלה.</p>}
            </div>
          )}
        </section>
      )}

      {delivery && (
        <fieldset className={`delivery grid min-w-0 gap-2 ${cardClass}`}>
          <legend className="px-1 text-lg font-bold">מסירה לתלמיד/ה</legend>
          <p className="text-sm text-muted-foreground">{delivery.enabled
            ? 'שליחת הדיווח מאשרת את התרגול הקיים שמתאים לכיסוי שסומן.'
            : 'מסירה אוטומטית לתלמיד/ה ממתינה להפעלה על ידי הבעלים. הדיווח והבחירה יישמרו.'}</p>
          {diagnosticOptions.map(topic => (
            <label key={topic.id} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 shrink-0" checked={diagnosticObjectiveIds.includes(topic.id)}
                disabled={busy} onChange={event => {
                  const selected = event.currentTarget.checked;
                  setDiagnostics(current => selected ? [...current, topic.id] : current.filter(id => id !== topic.id));
                }} />
              <span>תרגול אבחוני: {topic.title}</span>
            </label>
          ))}
          {!coverageAvailable ? (
            <p className="text-sm text-muted-foreground">כדי לבחור תרגול, סמנו נושא שנלמד או בחרו תרגול אבחוני.</p>
          ) : coverageMismatch && (
            <p className="text-sm text-muted-foreground">תרגול חלופי יוכן לפי הכיסוי שסומן ויישאר פרטי עד לאישור.</p>
          )}
          {coverageAvailable && delivery.homeworkApproval && (
            <p className="text-sm text-muted-foreground">
              <a href={delivery.homeworkApproval.url} target="_blank" rel="noreferrer" className="font-semibold text-primary underline underline-offset-2">בדיקת דף העבודה הנוכחי</a>
              {' '}· השליחה מאשרת את הגרסה הזו ואת התאמתה לנושאים שסומנו.
            </p>
          )}
          {delivery.materials.length ? delivery.materials.map(material => (
            <label key={material.materialId} className="material-option flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 shrink-0" checked={selection.includes(material.materialId)}
                disabled={busy || !coverageAvailable || (material.kind === 'homework' && !delivery.homeworkApproval)
                  || (intent?.status === 'applied' && intent.materialIds.includes(material.materialId))}
                onChange={event => {
                  const selected = event.currentTarget.checked;
                  setSelection(current => selected ? [...current, material.materialId] : current.filter(id => id !== material.materialId));
                }} />
              <span>
                <bdi className="block font-semibold">{material.title}</bdi>
                <span className="text-sm text-muted-foreground">{material.kind === 'homework' ? 'דף עבודה ב־Google Docs' : 'משחקי תרגול באתר'}</span>
              </span>
            </label>
          )) : <p className="text-sm text-muted-foreground">אין לשיעור הזה חומרים מוכנים למסירה.</p>}
          {practiceReview && (
            <div className="grid gap-2 rounded-xl bg-muted p-3">
              <p>תרגול חלופי מוכן לבדיקה.</p>
              <div className="flex flex-wrap gap-3 text-sm font-semibold text-primary underline underline-offset-2">
                <a href={safeHttpsUrl(practiceReview.homeworkUrl)} target="_blank" rel="noreferrer">דף העבודה</a>
                <a href={safeHttpsUrl(practiceReview.slidesUrl)} target="_blank" rel="noreferrer">חבילת הבדיקה הפרטית</a>
                {practiceReview.gameUrl && <a href={practiceReview.gameUrl} target="_blank" rel="noreferrer">בדיקת המשחקים</a>}
              </div>
              {practiceReview.reviewFindings.map((finding, index) => (
                <p key={index} className="text-sm text-muted-foreground">{finding.issue} — {finding.requestedChange}</p>
              ))}
              {selectionChanged && <p className="text-sm">כדי למסור את הבחירה המעודכנת, שמרו את השינויים בדיווח.</p>}
              <Button type="button" variant="outline" className="justify-self-start" disabled={!intent || busy || selectionChanged}
                onClick={() => void approvePractice()}>
                {practiceReview.homeworkEditedAfterReview || practiceReview.reviewError ? 'בדיקה עצמאית מחדש של הדף' : 'אישור ומסירת התרגול החלופי'}
              </Button>
            </div>
          )}
          {!!intent?.materialIds.length && (
            <div className="mt-2 grid gap-2 rounded-xl bg-muted p-3">
              {intent.status === 'applied' && <p role="status">נמסר לתלמיד/ה{intent.appliedAt ? <> · {fmtDate(intent.appliedAt)} <bdi>{fmtTime(intent.appliedAt)}</bdi></> : null} · <bdi>{intent.titles.join(' · ')}</bdi></p>}
              {intent.status === 'pending' && <p role="status">המסירה בתהליך. רעננו את הדף בעוד רגע כדי לראות אם הושלמה.</p>}
              {intent.status === 'disabled' && <p role="status">{delivery.enabled ? 'הבחירה נרשמה לפני שהמסירה הופעלה. אפשר למסור עכשיו.' : 'הבחירה נרשמה. המסירה ממתינה להפעלה על ידי הבעלים.'}</p>}
              {intent.status === 'failed' && !practiceReview && <p role="alert" className="font-semibold text-destructive"><span>המסירה לתלמיד/ה נכשלה</span>{intent.lastError ? <> (<bdi>{intent.lastError}</bdi>)</> : null}. הדיווח עצמו נשמר.</p>}
              {showRetry && (
                <>
                  {selectionChanged && <p className="text-sm">כדי למסור את הבחירה המעודכנת, שמרו את השינויים בדיווח.</p>}
                  <Button type="button" variant="outline" className="justify-self-start" disabled={busy || selectionChanged} onClick={() => void retryDelivery()}>
                    {retrying ? 'מנסים שוב…' : intent.status === 'failed' ? 'לנסות שוב' : 'מסירה עכשיו'}
                  </Button>
                </>
              )}
            </div>
          )}
        </fieldset>
      )}

      <label className={`note-field grid gap-2 font-semibold ${cardClass}`}>הערה
        <textarea rows={3} maxLength={2000} dir="auto" placeholder="הערה על השיעור (לא חובה)" value={note} disabled={busy}
          className={fieldClass} onChange={event => setNote(event.currentTarget.value)} />
      </label>
      {mode === 'current' && data.nativeSource && confirmed && (
        <p className="text-sm text-muted-foreground">השליחה מאשרת שלימדתי מגרסה <bdi>{data.nativeSource.slides.version}</bdi> של המצגת <bdi>{data.nativeSource.slides.name}</bdi>.</p>
      )}
      <div className="flex justify-end rounded-xl border border-border bg-card p-3 sm:p-4">
        <Button type="submit" disabled={!canSubmit} className="w-full sm:w-auto">{saving ? 'שולחים…' : data.report ? 'תיקון הדיווח' : 'שליחת הדיווח'}</Button>
      </div>
    </form>
  );
}
