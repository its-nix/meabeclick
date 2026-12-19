<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import type { PageData } from './$types';
  import { fmtDate, fmtTime } from '$lib/report/report-time.ts';

  type Delivery = NonNullable<Extract<PageData, { reportable: true }>['delivery']>;
  let { offer, bookingId, saving, nativeCoverage, coveredObjectives, diagnosticOptions, diagnosticObjectiveIds, diagnosticSelection = $bindable(), deliverySelection = $bindable(), retrying = $bindable(), formError = $bindable() }: {
    offer: Delivery;
    bookingId: number;
    saving: boolean;
    nativeCoverage: boolean;
    coveredObjectives: string[];
    diagnosticOptions: {id: string; title: string}[];
    diagnosticObjectiveIds: string[];
    diagnosticSelection: string[];
    deliverySelection: string[];
    retrying: boolean;
    formError: string | null;
  } = $props();
  let delivery = $derived(offer);

  const coverageAvailable = $derived(nativeCoverage && (coveredObjectives.length > 0 || diagnosticObjectiveIds.length > 0));
  const needsReplacement = $derived(delivery.materials.some(m => deliverySelection.includes(m.materialId) &&
    (diagnosticObjectiveIds.length || !m.objectiveIds || m.objectiveIds.some(id => !coveredObjectives.includes(id)))));
  function toggleDiagnostic(id: string) {
    diagnosticSelection = diagnosticSelection.includes(id)
      ? diagnosticSelection.filter(selected => selected !== id)
      : [...diagnosticSelection, id];
  }

  function toggleDelivery(id: string) {
    deliverySelection = deliverySelection.includes(id)
      ? deliverySelection.filter(selected => selected !== id)
      : [...deliverySelection, id];
  }
  const alreadyDelivered = (id: string) =>
    delivery?.intent?.status === 'applied' && delivery.intent.materialIds.includes(id);

  const deliverySelectionChanged = $derived(!!delivery?.intent && (
    !coverageAvailable ||
    JSON.stringify([...coveredObjectives].sort()) !== JSON.stringify(delivery.coveredObjectiveIds) ||
    JSON.stringify([...diagnosticObjectiveIds].sort()) !== JSON.stringify(delivery.diagnosticObjectiveIds) ||
    deliverySelection.length !== delivery.intent.materialIds.length ||
    deliverySelection.some(id => !delivery?.intent?.materialIds.includes(id))
  ));

  async function retryDelivery() {
    if (!delivery?.intent || saving || retrying || deliverySelectionChanged) return;
    const loaded = offer;
    retrying = true;
    formError = null;
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, retryDelivery: true, revision: delivery.intent.revision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'הניסיון החוזר נכשל');
      if (offer !== loaded) return;
      if (json.delivery?.lastError === 'practice_review_required') await invalidateAll();
      else delivery = { ...delivery, intent: json.delivery };
    } catch (err) {
      if (offer !== loaded) return;
      formError = (err as Error).message;
    } finally {
      retrying = false;
    }
  }

  async function approvePractice() {
    const review = delivery.practiceReview;
    if (!review || !delivery.intent || saving || retrying || deliverySelectionChanged) return;
    retrying = true;
    formError = null;
    try {
      const {releaseId, token, homeworkToken} = review;
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, approvePractice: {releaseId, token, homeworkToken, revision:delivery.intent.revision} }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'לא ניתן לאשר את התרגול');
      await invalidateAll();
    } catch (err) {
      formError = (err as Error).message;
    } finally {
      retrying = false;
    }
  }
</script>

<fieldset class="coverage delivery">
  <legend class="section-title">מסירה לתלמיד/ה</legend>
  {#if !delivery.enabled}
    <p class="notice">מסירה אוטומטית לתלמיד/ה ממתינה להפעלה על ידי הבעלים. הדיווח יישמר והבחירה תירשם, אבל שום חומר לא ייחשף לתלמיד/ה.</p>
  {:else}
    <p class="empty">שליחת הדיווח מאשרת את התרגול הקיים שמתאים לכיסוי שסומן.</p>
  {/if}
  {#each diagnosticOptions as topic (topic.id)}
    <label class="skill-check">
      <input type="checkbox" checked={diagnosticObjectiveIds.includes(topic.id)} disabled={saving || retrying}
        onchange={() => toggleDiagnostic(topic.id)} />
      <span>תרגול אבחוני: {topic.title}</span>
    </label>
  {/each}
  {#if !coverageAvailable}
    <p class="empty">כדי לבחור תרגול, סמנו נושא שנלמד או בחרו תרגול אבחוני.</p>
  {:else if needsReplacement}
    <p class="empty">תרגול חלופי יוכן לפי הכיסוי שסומן ויישאר פרטי עד לאישור.</p>
  {/if}
  {#if delivery.homeworkApproval && coverageAvailable}
    <p class="empty"><a href={delivery.homeworkApproval.url} target="_blank" rel="noreferrer">בדיקת דף העבודה הנוכחי</a> · השליחה מאשרת את הגרסה הזו ואת התאמתה לנושאים שסומנו.</p>
  {/if}
  {#each delivery.materials as m (m.materialId)}
    <label class="skill-check material-option">
      <input type="checkbox" checked={deliverySelection.includes(m.materialId)}
        disabled={saving || retrying || !coverageAvailable || (m.kind === 'homework' && !delivery.homeworkApproval) || alreadyDelivered(m.materialId)} onchange={() => toggleDelivery(m.materialId)} />
      <span class="skill-text">
        <span class="skill-title"><bdi>{m.title}</bdi></span>
        <span class="skill-branch">{m.kind === 'homework' ? 'דף עבודה ב־Google Docs' : 'משחקי תרגול באתר'}</span>
      </span>
    </label>
  {:else}
    <p class="empty">אין לשיעור הזה חומרים מוכנים לתלמיד/ה.</p>
  {/each}
  {#if delivery.practiceReview}
    {@const review = delivery.practiceReview}
    <p class="notice">תרגול חלופי מוכן לבדיקה.
      <a href={review.homeworkUrl} target="_blank" rel="noreferrer">דף העבודה</a> ·
      <a href={review.slidesUrl} target="_blank" rel="noreferrer">חבילת הבדיקה הפרטית</a>
      {#if review.gameUrl} · <a href={review.gameUrl} target="_blank" rel="noreferrer">בדיקת המשחקים</a>{/if}
    </p>
    {#each review.reviewFindings as finding}
      <p class="empty">{finding.issue} — {finding.requestedChange}</p>
    {/each}
    <button type="button" class="retry-btn" disabled={saving || retrying || deliverySelectionChanged} onclick={approvePractice}>
      {review.homeworkEditedAfterReview || review.reviewError ? 'בדיקה עצמאית מחדש של הדף' : 'אישור ומסירת התרגול החלופי'}
    </button>
  {/if}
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
    {:else if !delivery.practiceReview}
      <p class="banner error" role="alert">המסירה לתלמיד/ה נכשלה{intent.lastError ? ` (${intent.lastError})` : ''}. הדיווח עצמו נשמר.</p>
    {/if}
    <!-- A failure, a run cut short by a restart (stuck pending), or a choice
         recorded before the owner enabled delivery can all be run again;
         a retry joins a run in flight and never re-files the report. -->
    {#if !delivery.practiceReview && (intent.status === 'failed' || intent.status === 'pending' || (intent.status === 'disabled' && delivery.enabled))}
      {#if deliverySelectionChanged}
        <p class="empty">כדי למסור את הבחירה המעודכנת, שמרו את השינויים בדיווח.</p>
      {/if}
      <button type="button" class="retry-btn" disabled={retrying || saving || deliverySelectionChanged} onclick={retryDelivery}>
        {retrying ? 'מנסה שוב…' : intent.status === 'failed' ? 'ניסיון חוזר למסירה' : 'מסירה עכשיו'}
      </button>
    {/if}
  {/if}
</fieldset>

<style>
  .coverage {
    min-inline-size: 0;
    margin-block: 1rem;
    padding: .75rem;
    border: 1px solid var(--border);
    border-radius: 14px;
  }
  .section-title { font-size: 1rem; font-weight: 700; color: var(--text-primary); margin-bottom: 8px; }
  .empty { font-size: .86rem; color: var(--text-muted); padding: 6px 2px 12px; }
  .banner { border-radius: 12px; padding: 10px 14px; font-size: .86rem; margin-bottom: 12px; }
  .banner.error { background: rgba(220,38,38,0.08); border: 1.5px solid var(--danger); color: var(--danger); }
  .skill-check {
    display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;
    min-height: 44px; cursor: pointer;
  }
  .skill-check input[type='checkbox'] { width: 20px; height: 20px; flex-shrink: 0; }
  .skill-text { display: flex; flex-direction: column; min-width: 0; }
  .skill-title { font-size: .9rem; font-weight: 600; color: var(--text-primary); }
  .skill-branch { font-size: .75rem; color: var(--text-muted); }
  .retry-btn {
    font-family: inherit; font-size: .82rem; font-weight: 700;
    min-height: 44px; padding: 0 12px;
    border: 1.5px solid var(--border-strong); border-radius: var(--radius-pill);
    background: var(--bg-card); color: var(--text-primary); cursor: pointer;
  }
  .retry-btn:disabled { opacity: .55; cursor: default; }
  .notice, .delivery-status { font-size: .86rem; color: var(--text-primary); line-height: 1.6; padding: 6px 2px; }
</style>
