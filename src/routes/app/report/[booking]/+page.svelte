<script lang="ts">
  import { fmtDate, fmtTime } from './report-time.ts';
  import { page } from '$app/state';
  import { safeTutorReturn } from '$lib/tutor-return.ts';
  // Filing saves the tutor's assessment and the selected practice together.
  // Corrections open with the saved coverage. Assessments require a tutor choice.
  import { untrack } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { STATUSES, STATUS_LABEL, type SkillStatus } from '$lib/plan-status.ts';
  import { topicsFor, skillsForMode, skillsForTopic, type Topic, type CoverageMode } from './coverage-skills.ts';
  import LegacySkillConfirmation from './LegacySkillConfirmation.svelte';
  import QuickAssessment from './QuickAssessment.svelte';
  import type { Suggestion } from '$lib/skill-suggestion.ts';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const returnTo = $derived(safeTutorReturn(page.url.searchParams.get('returnTo'), page.url.origin,
    data.reportable && !data.canOpenEnrollmentPlan ? '/app/dashboard' : '/app/students/' + encodeURIComponent(data.student.code)));

  // Local mirror of the shape +page.server.ts hands us — same convention
  // the plan page uses, rather than importing across the server/client
  // boundary even for a type.
  interface SkillRow {
    id: number;
    title: string;
    topic: string;
    branch: string;
    /* The imported type, not a hand-copy: the engine and this form must not
       be able to disagree about the shape. See $lib/skill-suggestion.ts. */
    draft: Suggestion | null;
  }
  interface FiledEntry { title: string; status: SkillStatus }

  // The loader answers a slimmer shape (booking/student/subject/reason
  // alone) for a cancelled or not-yet-ended lesson — item 4's fix, so the
  // form itself is never even built for a lesson /api/reports would refuse
  // anyway. These default to empty rather than reading undefined fields.
  let suggested = $derived((data.reportable ? data.suggested : []) as SkillRow[]);
  let rest = $derived((data.reportable ? data.rest : []) as SkillRow[]);
  let filedEntries = $derived((data.reportable ? data.filedEntries : []) as FiledEntry[]);

  const initialSkills = () => data.reportable && !data.legacySkillChecklist ? [...data.coveredSkillIds] : [];
  let coveredSkillIds = $state<number[]>(untrack(initialSkills));
  let checklistConfirmed = $state(false);
  let skillOverrides = new Map<number, boolean>();
  let statusChoice = $state<Record<number, SkillStatus | ''>>({});
  // `note` MUST have a real value on the very first render, server-side
  // included, where no $effect ever runs (same reasoning as the plan
  // page's `planRow`/`tree`/`events` seeding) — a correction opened with
  // no JS, or before hydration completes, must already show the note she
  // filed, not an empty box that only fills in once an effect runs.
  // Fix round 1, item 1: this used to be seeded only inside the $effect
  // below, so the server rendered a blank textarea and only client-side
  // hydration ever wrote the real value into it.
  let note = $state(untrack(() => (data.reportable ? data.report?.note : null) ?? ''));
  let history = $derived(data.reportable ? data.coverageHistory : []);
  let priorCoverage = $derived(history.at(-1)?.coverage);
  let nativeSource = $derived(data.reportable ? data.nativeSource : null);
  let pinned = $derived(priorCoverage?.source === 'native' ? priorCoverage.bundle : null);
  const coverageDrafts = new Map<CoverageMode, { topics: Topic[]; skills: number[] }>();
  // A new native report defaults to the verified current deck; corrections keep what was filed.
  const startMode = (): CoverageMode =>
    pinned ? 'saved' : priorCoverage ? 'manual' : (data.reportable ? data.defaultMode : '');
  let mode = $state<CoverageMode>(untrack(startMode));
  let objectiveSkills = $derived<Record<string, number | null>>(
    data.reportable ? (mode === 'saved' ? data.savedObjectiveSkills : data.objectiveSkills) : {},
  );
  let confirmed = $state(false);
  let topics = $state<Topic[]>(untrack(() => topicsFor(startMode(), priorCoverage, nativeSource?.objectives)));
  let delivery = $derived(data.reportable ? data.delivery : null);
  const startSelection = (): string[] => {
    const offer = data.reportable ? data.delivery : null;
    if (!offer) return [];
    return offer.intent ? [...offer.intent.materialIds] : [];
  };
  let diagnosticObjectiveIds=$state<string[]>([]);
  let deliverySelection = $state<string[]>(untrack(startSelection));
  // A file is reusable only when every exercise has a known, taught objective.
  function suitableMaterial(m: { objectiveIds: string[] | null }): boolean {
    return (mode === 'current' || mode === 'saved') && !!m.objectiveIds?.length &&
      m.objectiveIds.every(id => topics.some(topic => topic.objectiveId === id && topic.covered === true));
  }
  let suitableSelection = $derived(deliverySelection.filter(id =>
    delivery?.materials.some(m => m.materialId === id)));
  let retrying = $state(false);
  let submitting = $state(false);
  let initialized = $state(false);
  const controlsDisabled = $derived(!initialized || submitting);
  let formError = $state<string | null>(null);
  let searchOpen = $state(false);
  let searchTerm = $state('');

  // Re-seeded whenever the server hands us a different lesson (a fresh
  // navigation to another /app/report/<booking>) — the same "resync from
  // the server" discipline the plan page uses for its subject switch.
  // This never runs during SSR, which is exactly why `note` above also has
  // its own synchronous initial value.
  $effect(() => {
    if (!data.reportable) return;
    coverageDrafts.clear();
    coveredSkillIds = initialSkills();
    checklistConfirmed = false;
    skillOverrides = new Map();
    statusChoice = {};
    note = data.report?.note ?? '';
    resetCoverage(startMode());
    deliverySelection = startSelection();
    diagnosticObjectiveIds=[];
    submitting = false;
    formError = null;
    searchOpen = false;
    searchTerm = '';
    initialized = true;
  });

  function resetCoverage(selected: CoverageMode) {
    mode = selected;
    confirmed = false;
    topics = topicsFor(selected, priorCoverage, nativeSource?.objectives);
  }

  function changeCoverage(selected: CoverageMode) {
    if (!data.reportable) return;
    checklistConfirmed = false;
    coverageDrafts.set(mode, { topics, skills: coveredSkillIds });
    const draft = coverageDrafts.get(selected);
    resetCoverage(selected);
    if (draft) {
      topics = draft.topics;
      coveredSkillIds = draft.skills;
      return;
    }
    coveredSkillIds = skillsForMode(selected, data.report ? initialSkills() : [],
      priorCoverage?.source === 'native' ? priorCoverage.topics : [],
      data.savedObjectiveSkills, data.objectiveSkills, skillOverrides);
  }

  let skillTitle = $derived(new Map([...suggested, ...rest].map(s => [s.id, s.title])));

  /** An objective marked not taught un-ticks its plan skill (unless another taught objective maps to it), and back. */
  function setTopicCovered(topic: Topic, raw: string) {
    const covered = raw === 'true' ? true : raw === 'false' ? false : '';
    topic.covered = covered;
    coveredSkillIds = skillsForTopic(topic, topics, objectiveSkills, skillTitle, coveredSkillIds);
  }

  function toggleDelivery(id: string) {
    deliverySelection = deliverySelection.includes(id)
      ? deliverySelection.filter(selected => selected !== id)
      : [...deliverySelection, id];
  }
  let deliverySelectionChanged=$derived(!!delivery?.intent&&(deliverySelection.length!==delivery.intent.materialIds.length||deliverySelection.some(id=>!delivery?.intent?.materialIds.includes(id))));
  const alreadyDelivered = (id: string) =>
    delivery?.intent?.status === 'applied' && delivery.intent.materialIds.includes(id);

  async function retryDelivery() {
    if (!data.reportable || controlsDisabled || retrying || deliverySelectionChanged) return;
    retrying = true;
    formError = null;
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: data.booking.id, retryDelivery: true, revision: delivery?.intent?.revision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'הניסיון החוזר נכשל');
      await invalidateAll();
    } catch (err) {
      formError = (err as Error).message;
    } finally {
      retrying = false;
    }
  }

  let filteredRest = $derived(
    searchTerm.trim() ? rest.filter(s => s.title.includes(searchTerm.trim())) : [],
  );

  let canSubmit = $derived(
    !controlsDisabled && !retrying &&
    (!data.reportable || !data.requiresCoverage || !!mode) &&
    (!data.reportable || !data.legacySkillChecklist || checklistConfirmed) &&
    (mode !== 'current' || confirmed) &&
    (!mode || topics.every(topic => topic.title.trim() && topic.covered !== '')),
  );

  function toggleCovered(id: number) {
    skillOverrides.set(id, !coveredSkillIds.includes(id));
    coveredSkillIds = coveredSkillIds.includes(id)
      ? coveredSkillIds.filter(selected => selected !== id)
      : [...coveredSkillIds, id];
  }

  function setStatus(id: number, e: Event) {
    statusChoice[id] = (e.currentTarget as HTMLSelectElement).value as SkillStatus | '';
  }

  function acceptDraft(id: number, status: SkillStatus) {
    statusChoice[id] = status;
  }

  async function submit() {
    if (!canSubmit || !data.reportable) return;
    submitting = true;
    formError = null;
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: data.booking.id,
          expectedFiling: data.expectedFiling,
          coverage: mode === 'manual' ? { source: 'manual', topics } : mode ? {
            source: 'native', selection: mode, token: mode === 'saved' ? pinned?.token : nativeSource?.token,
            expectedObjectiveSkills: mode === 'current' ? data.objectiveSkills : undefined,
            confirmed, topics,
          } : undefined,
          note: note.trim() ? note.trim() : null,
          coveredSkillIds: data.planId === null ? undefined : coveredSkillIds.filter(id => skillTitle.has(id)),
          delivery: data.delivery ? { materialIds: suitableSelection, binding: data.delivery.binding,homeworkToken:data.delivery.homeworkApproval?.token,diagnosticObjectiveIds:diagnosticObjectiveIds.filter(id=>topics.some(t=>t.objectiveId===id&&!t.covered)) } : undefined,
          entries: Object.entries(statusChoice).filter(([, status]) => status)
            .map(([id, status]) => ({ nodeId: Number(id), status })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'שגיאה בשמירת הדיווח');
      // The report is saved. A delivery that failed or is still running is
      // shown here (with a retry) rather than navigated away from.
      if (json.delivery?.status === 'failed' || json.delivery?.status === 'pending') {
        await invalidateAll();
        return;
      }
      // Back to the plan, with the filter that shows exactly what this
      // report just moved — she should never have to go hunting for it.
      if (!json.planTarget) {
        await goto('/app/dashboard');
        return;
      }
      const query = `?subject=${encodeURIComponent(json.planTarget.subject)}&filter=changed`;
      goto(`/app/plan/${encodeURIComponent(json.planTarget.code)}${query}&returnTo=${encodeURIComponent(returnTo)}`);
    } catch (err) {
      // Saving is never optimistic: a failure leaves the form exactly as
      // the tutor left it and shows the server's own message.
      formError = (err as Error).message;
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:head>
  <title>דיווח שיעור — {data.student.name}</title>
</svelte:head>

<main class="page">
  <nav class="return-nav" aria-label="חזרה לסביבת העבודה">
  <a class="back" href={returnTo}>חזרה לסביבת העבודה</a>
  <a class="back overview-link" href="/app/dashboard">סקירה תפעולית</a>
  </nav>

  <h1 class="title">
    דיווח שיעור · {data.student.name}{data.subject ? ` · ${data.subject}` : ''}
  </h1>
  <p class="lesson-time">{fmtDate(data.booking.start)} · {fmtTime(data.booking.start)}–{fmtTime(data.booking.end)}</p>

  {#if formError}
    <p class="banner error" role="alert">{formError}</p>
  {/if}

  {#if data.reportable}
    <fieldset class="coverage">
      <legend class="section-title">נושאים שנלמדו</legend>
      <label class="field">
        <span>חומר השיעור</span>
        <select value={mode} onchange={(event) => changeCoverage(event.currentTarget.value as CoverageMode)} disabled={controlsDisabled}>
          <option value="" disabled={data.requiresCoverage}>{data.requiresCoverage ? 'בחרו חומר לשיעור' : 'דיווח ללא פירוט נושאים'}</option>
          <option value="manual">דיווח נושאים ידני</option>
          {#if pinned}<option value="saved">גרסת המצגת שנשמרה בדיווח</option>{/if}
          {#if nativeSource && nativeSource.token !== pinned?.token}
            <option value="current">הגרסה הנוכחית של המצגת ב־Drive</option>
          {/if}
        </select>
      </label>
      {#if data.nativeUnavailable}
        <p class="empty">אימות גרסת המצגת הנוכחית ב־Drive אינו זמין כרגע.</p>
      {/if}
      {#if mode === 'current' && nativeSource}
        <p><a href={nativeSource.url} target="_blank" rel="noreferrer"><bdi>{nativeSource.slides.name}</bdi></a>
          · גרסה <bdi>{nativeSource.slides.version}</bdi> · {fmtDate(nativeSource.slides.modifiedAt)} {fmtTime(nativeSource.slides.modifiedAt)}</p>
        <label class="skill-check">
          <input type="checkbox" bind:checked={confirmed} disabled={controlsDisabled} />
          לימדתי מהגרסה הזו של המצגת
        </label>
        <p class="empty">הנושאים המוצעים מבוססים על התכנון המקורי של השיעור. אפשר להוסיף נושאים שעלו בשיעור.</p>
      {:else if mode === 'saved' && pinned}
        <p><bdi>{pinned.slides.name}</bdi> · גרסה <bdi>{pinned.slides.version}</bdi></p>
      {/if}
      {#if mode}
        {#each topics as topic, i}
          <div class="coverage-topic">
            {#if topic.objectiveId}
              <strong><bdi>{topic.title}</bdi></strong>
              {#if objectiveSkills[topic.objectiveId]}
                <span class="mapped-skill">יכולת בתכנית: <bdi>{skillTitle.get(objectiveSkills[topic.objectiveId]!) ?? 'היכולת כבר אינה ברשימת היכולות'}</bdi></span>
              {/if}
            {:else}
              <label class="field">
                <span>שם הנושא</span>
                <input type="text" maxlength="200" dir="auto" bind:value={topic.title} disabled={controlsDisabled} />
              </label>
            {/if}
            <label class="field">
              <span>כיסוי הנושא</span>
              <select value={topic.covered} disabled={controlsDisabled}
                onchange={(event) => setTopicCovered(topic, event.currentTarget.value)}>
                <option value="">בחרו</option>
                <option value={true}>נלמד</option>
                <option value={false}>לא נלמד</option>
              </select>
            </label>
            <label class="field">
              <span>הערה פרטית למורה (לא חובה)</span>
              <textarea rows="2" maxlength="2000" dir="auto" bind:value={topic.comment} disabled={controlsDisabled}></textarea>
            </label>
            {#if !topic.objectiveId}
              <button type="button" class="search-toggle" disabled={controlsDisabled}
                onclick={() => topics.splice(i, 1)}>הסרת נושא</button>
            {/if}
          </div>
        {/each}
        {#if topics.length === 0}
          <p class="empty">הדיווח יישמר עם אפס נושאים שנלמדו.</p>
        {/if}
        <button type="button" class="search-toggle" disabled={controlsDisabled || topics.length >= 40}
          onclick={() => topics.push({ title: '', covered: '', comment: null })}>הוספת נושא</button>
      {/if}
      {#if history.length}
        <details class="coverage-history">
          <summary>דיווחי כיסוי קודמים</summary>
          <ul>
            {#each history as filing (filing.id)}
              <li>
                <time datetime={filing.at}>{fmtDate(filing.at)} · {fmtTime(filing.at)}</time>
                {#if filing.coverage.source === 'native'}
                  · <bdi>{filing.coverage.bundle.slides.name}</bdi> · גרסה <bdi>{filing.coverage.bundle.slides.version}</bdi>
                {/if}
                {#if filing.coverage.topics.length}
                  <ul>
                    {#each filing.coverage.topics as topic}
                      <li><bdi>{topic.title}</bdi> · {topic.covered ? 'נלמד' : 'לא נלמד'}{#if topic.comment} · <bdi>{topic.comment}</bdi>{/if}</li>
                    {/each}
                  </ul>
                {:else}
                  · אפס נושאים שנלמדו
                {/if}
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </fieldset>
  {/if}

  {#if !data.reportable}
    <!-- Item 4: the loader used to check only that the booking exists, so
         a lesson cancelled after the prompt email went out (or a stale
         link opened before the lesson ends — /api/reports refuses both
         with a 400) still rendered the whole fillable form. She now finds
         out before typing anything, not after a rejected submit. -->
    <p class="no-plan">{data.reason}</p>
  {:else if data.planId === null && !data.canOpenEnrollmentPlan}
    <p class="no-plan">אפשר לדווח על השיעור כאן. עדכון התכנית מתבצע על ידי המורה האחראי/ת לתכנית.</p>
  {:else if data.planId === null}
    <p class="no-plan">
      אין עדיין תכנית {data.subject ? `ל${data.subject}` : ''} לתלמיד/ה הזה/ו.
      <a href="/app/plan/{data.student.code}{data.subject ? `?subject=${encodeURIComponent(data.subject)}` : ''}">
        יצירת תכנית
      </a>
    </p>
  {:else}
    {#if data.report && filedEntries.length}
      <!-- Assessments stay blank so re-filing records only new judgments. -->
      <p class="filed-summary">
        בדיווח הקודם: {filedEntries.map(e => `${e.title} — ${STATUS_LABEL[e.status]}`).join(' · ')}
      </p>
    {/if}

    <h2 class="section-title">מה עברתם בתכנית הלימודים?</h2>
    <p class="empty">סמנו את היכולות שנלמדו בשיעור. אפשר גם להוסיף הערכת הבנה לכל יכולת.</p>
    <p class="empty" aria-live="polite">יכולות שסומנו כנלמדות: {coveredSkillIds.length}</p>

    {#if data.legacySkillChecklist}
      <LegacySkillConfirmation titles={data.coveredSkillIds.flatMap(id => skillTitle.get(id) ?? [])}
        bind:confirmed={checklistConfirmed} disabled={controlsDisabled} />
    {/if}
    {#if suggested.length}
      <div class="skill-list">
        {#each suggested as s (s.id)}
          <div class="skill-row">
            <label class="skill-check">
              <input type="checkbox" checked={coveredSkillIds.includes(s.id)} onchange={() => toggleCovered(s.id)}
                aria-label="נלמד בשיעור: {s.title}" disabled={controlsDisabled} />
              <span class="skill-text">
                <span class="skill-title">{s.title}</span>
                <span class="skill-branch">{s.branch}</span>
              </span>
            </label>
            <QuickAssessment title={s.title} bind:value={statusChoice[s.id]} disabled={controlsDisabled} />
            <select
              value={statusChoice[s.id] ?? ''}
              disabled={controlsDisabled}
              onchange={(e) => setStatus(s.id, e)}
              aria-label="הערכת הבנה עבור {s.title}"
            >
              <option value="">הערכת הבנה (לא חובה)</option>
              {#each STATUSES as st (st)}
                <option value={st}>{STATUS_LABEL[st]}</option>
              {/each}
            </select>
          </div>
          {#if s.draft}
            {@const d = s.draft}
            <!-- A draft from the practice already recorded. It says
                 "הצעה" in words and shows its counts, so it can be checked
                 against rows rather than believed — and so it is never
                 distinguishable from a filed status by colour alone. -->
            <div class="draft">
              <span class="draft-label">הצעה לפי תרגול: <strong>{STATUS_LABEL[d.status]}</strong></span>
              <span class="draft-why">{d.why}</span>
              <button
                type="button" class="draft-accept" disabled={controlsDisabled}
                onclick={() => acceptDraft(s.id, d.status)}
              >אימוץ ההצעה</button>
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      <p class="empty">אין כרגע יכולות מומלצות — אפשר לחפש אחת בתכנית למטה.</p>
    {/if}

    <div class="search-block">
      <button
        type="button" class="search-toggle" aria-expanded={searchOpen}
        onclick={() => (searchOpen = !searchOpen)}
      >
        {searchOpen ? '−' : '+'} חפשו יכולת אחרת בתכנית
      </button>
      {#if searchOpen}
        <input
          class="search-input" type="text" placeholder="חיפוש יכולת…"
          bind:value={searchTerm} disabled={controlsDisabled}
        />
        {#if searchTerm.trim() && filteredRest.length}
          <div class="skill-list">
            {#each filteredRest as s (s.id)}
              <div class="skill-row">
                <label class="skill-check">
                  <input type="checkbox" checked={coveredSkillIds.includes(s.id)} onchange={() => toggleCovered(s.id)}
                    aria-label="נלמד בשיעור: {s.title}" disabled={controlsDisabled} />
                  <span class="skill-text">
                    <span class="skill-title">{s.title}</span>
                    <span class="skill-branch">{s.topic} · {s.branch}</span>
                  </span>
                </label>
                <QuickAssessment title={s.title} bind:value={statusChoice[s.id]} disabled={controlsDisabled} />
                <select
                  value={statusChoice[s.id] ?? ''}
                  disabled={controlsDisabled}
                  onchange={(e) => setStatus(s.id, e)}
                  aria-label="הערכת הבנה עבור {s.title}"
                >
                  <option value="">הערכת הבנה (לא חובה)</option>
                  {#each STATUSES as st (st)}
                    <option value={st}>{STATUS_LABEL[st]}</option>
                  {/each}
                </select>
              </div>
              {#if s.draft}
                {@const d = s.draft}
                <div class="draft">
                  <span class="draft-label">הצעה לפי תרגול: <strong>{STATUS_LABEL[d.status]}</strong></span>
                  <span class="draft-why">{d.why}</span>
                  <button
                    type="button" class="draft-accept" disabled={controlsDisabled}
                    onclick={() => acceptDraft(s.id, d.status)}
                  >אימוץ ההצעה</button>
                </div>
              {/if}
            {/each}
          </div>
        {:else if searchTerm.trim()}
          <p class="empty">לא נמצאה יכולת מתאימה.</p>
        {/if}
      {/if}
    </div>
  {/if}

  {#if data.reportable && delivery}
    <fieldset class="coverage delivery">
      <legend class="section-title">מסירה לתלמיד/ה</legend>
      {#if !delivery.enabled}
        <p class="notice">מסירה אוטומטית לתלמיד/ה ממתינה להפעלה על ידי הבעלים. הדיווח יישמר והבחירה תירשם, אבל שום חומר לא ייחשף לתלמיד/ה.</p>
      {:else}
        <p class="empty">שליחת הדיווח מאשרת את החומרים המסומנים ומוסרת אותם לתלמיד/ה. הערות המורה, הערות הדוברים ומפתחות הפתרון לא נמסרים.</p>
      {/if}
      {#if data.nativeSource && topics.some(t=>!t.covered)}
        <p class="empty">אם נדרש תרגול מקדים או אבחוני בנושא שלא נלמד, בחרו אותו במפורש. הבחירה אינה מסמנת שהנושא נלמד או שקיים פער מאומת.</p>
        {#each data.nativeSource.objectives.filter(o=>topics.some(t=>t.objectiveId===o.id&&!t.covered)) as objective}
          <label class="skill-check"><input type="checkbox" checked={diagnosticObjectiveIds.includes(objective.id)} disabled={controlsDisabled} onchange={()=>{diagnosticObjectiveIds=diagnosticObjectiveIds.includes(objective.id)?diagnosticObjectiveIds.filter(id=>id!==objective.id):[...diagnosticObjectiveIds,objective.id];}} />אבחון / תרגול מקדים: {objective.title}</label>
        {/each}
      {/if}
      {#if delivery.homeworkApproval}
        <p class="empty"><a href={delivery.homeworkApproval.url} target="_blank" rel="noreferrer">בדיקת דף העבודה הנוכחי</a> · אישור המסירה מאשר שדף זה מכיל רק את הנושאים שסומנו. שינוי בדף יחייב אישור מחדש.</p>
      {/if}
      {#if delivery.practiceReview}
        {#if delivery.practiceReview.reviewError}<p class="empty">הבדיקה העצמאית טרם אושרה. התרגול נשאר פרטי; אפשר לתקן את הדף ולנסות בדיקה חוזרת.</p>{/if}
        {#each delivery.practiceReview.reviewFindings as finding}<p class="empty">{finding.issue} — {finding.requestedChange}</p>{/each}
        <p class="empty">{#if delivery.practiceReview.homeworkEditedAfterReview}דף העבודה נערך. הפעולה הבאה תפעיל בדיקה עצמאית של הדף הנוכחי; אחריה נדרש אישור חדש.{/if} תרגול חלופי מוכן לבדיקה: {delivery.practiceReview.objectives.map(o=>o.title).join(' · ')}.
          <a href={delivery.practiceReview.homeworkUrl} target="_blank" rel="noreferrer">דף העבודה</a> ·
          <a href={delivery.practiceReview.slidesUrl} target="_blank" rel="noreferrer">חבילת הבדיקה הפרטית</a></p>
        <button type="button" disabled={controlsDisabled || retrying} onclick={async()=>{
          retrying=true;
          try{
            const response=await fetch('/api/reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookingId:data.booking.id,approvePractice:delivery?.practiceReview})});
            const result=await response.json();if(!response.ok)throw Error(result.error);
            await invalidateAll();
          }catch(e){formError=(e as Error).message;}finally{retrying=false;}
        }}>{delivery.practiceReview.homeworkEditedAfterReview || delivery.practiceReview.reviewError ? 'בדיקה עצמאית מחדש של הדף הנוכחי' : 'בדקתי את התרגול החלופי והוא מתאים לכיסוי — אישור ומסירה'}</button>
      {/if}
      {#each delivery.materials as m (m.materialId)}
        <label class="skill-check delivery-material">
          <input type="checkbox" checked={suitableSelection.includes(m.materialId)}
            disabled={controlsDisabled || retrying || alreadyDelivered(m.materialId)} onchange={() => toggleDelivery(m.materialId)} />
          <span class="skill-text">
            <span class="skill-title"><bdi>{m.title}</bdi></span>
            <span class="skill-branch">{m.kind === 'homework' ? 'דף עבודה ב־Google Docs' : 'משחקי תרגול באתר'}</span>
            {#if !suitableMaterial(m)}
              <span class="skill-branch">יוכן תרגול מתאים לנושאים שסומנו בלבד. לאחר בדיקה עצמאית תידרש בדיקתכם ואישור התוכן החדש לפני מסירה.</span>
            {/if}
          </span>
        </label>
      {:else}
        <p class="empty">אין לשיעור הזה חומרים מוכנים לתלמיד/ה.</p>
      {/each}
      {#if delivery.intent && delivery.intent.materialIds.length}
        {@const intent = delivery.intent}
        {#if intent.status === 'applied'}
          <p class="delivery-status">נמסר לתלמיד/ה{intent.appliedAt ? ` · ${fmtDate(intent.appliedAt)} ${fmtTime(intent.appliedAt)}` : ''}: <bdi>{intent.titles.join(' · ')}</bdi></p>
        {:else if intent.status === 'pending'}
          <p class="delivery-status" aria-live="polite">המסירה בתהליך. רעננו את העמוד בעוד רגע כדי לראות אם הושלמה.</p>
        {:else if intent.status === 'disabled'}
          <p class="delivery-status">{delivery.enabled
            ? 'הבחירה נרשמה לפני שהמסירה הופעלה. אפשר למסור עכשיו.'
            : 'הבחירה נרשמה. המסירה ממתינה להפעלה על ידי הבעלים.'}</p>
        {:else}
          <p class="banner error" role="alert">המסירה לתלמיד/ה נכשלה{intent.lastError ? ` (${intent.lastError})` : ''}. הדיווח עצמו נשמר.</p>
        {/if}
        <!-- A failure, a run cut short by a restart (stuck pending), or a choice
             recorded before the owner enabled delivery can all be run again;
             a retry joins a run in flight and never re-files the report. -->
        {#if intent.status === 'failed' || intent.status === 'pending' || (intent.status === 'disabled' && delivery.enabled)}
          <button type="button" class="retry-btn" disabled={retrying || controlsDisabled || deliverySelectionChanged} onclick={retryDelivery}>
            {retrying ? 'מנסה שוב…' : intent.status === 'failed' ? 'ניסיון חוזר למסירה' : 'מסירה עכשיו'}
          </button>
        {/if}
      {/if}
    </fieldset>
  {/if}

  {#if data.reportable}
    <label class="field note-field">
      <span>הערה</span>
      <textarea
        rows="3" maxlength="2000" placeholder="הערה על השיעור (לא חובה)"
        bind:value={note} disabled={controlsDisabled}
      ></textarea>
    </label>

    {#if mode === 'current' && nativeSource && confirmed}
      <p class="empty">השליחה מאשרת שלימדתי מגרסה <bdi>{nativeSource.slides.version}</bdi> של המצגת <bdi>{nativeSource.slides.name}</bdi>.</p>
    {/if}
    <button class="submit-btn" disabled={!canSubmit} onclick={submit}>
      {submitting ? 'שולח…' : (data.report ? 'תיקון הדיווח' : 'שליחת הדיווח')}
    </button>
  {/if}
</main>

<style>
  :global(body) { background: var(--bg-base); }

  .page { max-width: 640px; margin: 0 auto; padding: 1.4rem 1rem 4rem; }

  .back {
    display: inline-flex; align-items: center; min-height: 44px;
    font-size: .88rem; font-weight: 700; color: var(--text-muted);
  }
  .title { font-size: 1.2rem; font-weight: 700; color: var(--text-primary); margin: 6px 0 2px; }
  .lesson-time { font-size: .85rem; color: var(--text-muted); margin-bottom: 14px; }

  .coverage {
    min-inline-size: 0;
    margin-block: 1rem;
    padding: .75rem;
    border: 1px solid var(--border);
    border-radius: 14px;
  }
  .coverage-topic {
    display: grid;
    gap: .5rem;
    padding-block: .75rem;
    border-block-end: 1px solid var(--border);
  }
  .coverage-topic input { min-inline-size: 0; }
  .coverage-history { margin-block-start: .75rem; overflow-wrap: anywhere; }

  .banner { border-radius: 12px; padding: 10px 14px; font-size: .86rem; margin-bottom: 12px; }
  .banner.error { background: rgba(220,38,38,0.08); border: 1.5px solid var(--danger); color: var(--danger); }

  .no-plan {
    background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 14px;
    padding: 14px; font-size: .9rem; color: var(--text-primary); line-height: 1.7; margin-bottom: 14px;
  }
  .no-plan a { font-weight: 700; }

  .filed-summary {
    background: var(--bg-surface); border: 1.5px solid var(--border); border-radius: 12px;
    padding: 10px 12px; font-size: .84rem; color: var(--text-muted-strong); line-height: 1.6;
    margin-bottom: 12px;
  }

  .section-title { font-size: 1rem; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; }
  .empty { font-size: .86rem; color: var(--text-muted); padding: 6px 2px 12px; }

  .skill-list {
    display: flex; flex-direction: column;
    background: var(--bg-card); border: 1.5px solid var(--border); border-radius: 14px;
    margin-bottom: 10px; overflow: hidden;
  }
  .skill-row {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--border);
  }
  .skill-row:last-child { border-bottom: none; }
  .skill-check {
    display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;
    min-height: 44px; cursor: pointer;
  }
  .skill-check input[type='checkbox'] { width: 20px; height: 20px; flex-shrink: 0; }
  .skill-text { display: flex; flex-direction: column; min-width: 0; }
  .skill-title { font-size: .9rem; font-weight: 600; color: var(--text-primary); }
  .skill-branch { font-size: .75rem; color: var(--text-muted); }

  /* A draft, not a decision. Set apart by a dashed edge and by the word
     «הצעה» rather than by colour, so it stays legible in greyscale and to
     a colour-blind reader — the same rule the rest of the app follows for
     status. 44px tap target on the accept button, like every other control
     a tutor uses on a phone. */
  .draft {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
    margin: 0 0 10px; padding: 8px 10px;
    border: 1px dashed var(--border); border-radius: 8px;
  }
  .draft-label { font-size: .85rem; }
  .draft-why { font-size: .8rem; color: var(--text-muted); }
  .draft-accept {
    font-family: inherit; font-size: .82rem; font-weight: 700;
    min-height: 44px; padding: 0 14px; margin-inline-start: auto;
    border: 1px solid var(--border); border-radius: var(--radius-pill);
    background: var(--bg-card); color: var(--accent); cursor: pointer;
  }
  .draft-accept:disabled { opacity: .55; cursor: default; }

  select {
    min-height: 44px; flex-shrink: 0; border: 1.5px solid var(--border-strong); border-radius: 10px;
    padding: 6px 8px; font-family: inherit; font-size: 16px; color: var(--text-primary);
    background: var(--bg-card);
  }
  select:disabled { opacity: .55; }

  .search-block { margin-bottom: 16px; }
  .search-toggle {
    min-height: 44px; width: 100%; text-align: end; background: none; border: none;
    font-family: inherit; font-size: .85rem; font-weight: 700; color: var(--accent); cursor: pointer;
  }
  .search-input {
    width: 100%; min-height: 44px; border: 1.5px solid var(--border-strong); border-radius: 10px;
    padding: 8px 10px; font-family: inherit; font-size: 16px; color: var(--text-primary);
    background: var(--bg-card); margin-bottom: 8px;
  }

  .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 14px; }
  .field span { font-size: .78rem; font-weight: 700; color: var(--text-muted); }
  .field textarea {
    min-height: 88px; border: 1.5px solid var(--border-strong); border-radius: 10px;
    padding: 8px 10px; font-family: inherit; font-size: 16px; color: var(--text-primary);
    background: var(--bg-card); resize: vertical;
  }

  .submit-btn {
    width: 100%; min-height: 48px; border: none; border-radius: var(--radius-pill);
    background: var(--action-fill); color: #fff; font-family: inherit; font-weight: 700;
    font-size: .95rem; cursor: pointer;
  }
  .submit-btn:disabled { opacity: .5; cursor: default; }
  .mapped-skill { font-size: .8rem; color: var(--text-muted); }
  .return-nav { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 20px; margin-bottom: 8px; }
</style>
