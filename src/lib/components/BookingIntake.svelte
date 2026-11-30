<script lang="ts">
  /**
   * Reusable Hebrew RTL learner intake fieldset for the booking flow.
   *
   * Matches the booking page's existing visual style and tokens. Prefills
   * existing values, shows Bagrut units only for grades 10–12, and collapses
   * already-known fields behind an "עדכון פרטים" toggle so returning families
   * only see missing fields by default.
   */
  import type { LearnerIntake } from '$lib/server/booking-contracts.ts';

  const BAGRUT_GRADES = new Set(['כיתה י', 'כיתה יא', 'כיתה יב']);

  function isBagrutGrade(value: string | null | undefined): boolean {
    if (!value) return false;
    const normalized = value.trim().replace(/['׳"״]/g, '').replace(/\s+/g, ' ');
    return BAGRUT_GRADES.has(normalized);
  }

  interface Props {
    intake?: LearnerIntake | null;
    grade?: string | null;
    errors?: Partial<Record<string, string>>;
    disabled?: boolean;
    idPrefix?: string;
  }

  let {
    intake = null,
    grade = null,
    errors = {},
    disabled = false,
    idPrefix = 'intake',
  }: Props = $props();

  let bagrutUnits = $state('');
  let schoolTopics = $state('');
  let difficulties = $state('');
  let goals = $state('');
  let upcomingExamDate = $state('');
  let upcomingExamNote = $state('');
  let materialLinks = $state('');
  let showKnown = $state(false);

  $effect(() => {
    bagrutUnits = intake?.bagrutUnits != null ? String(intake.bagrutUnits) : '';
    schoolTopics = intake?.schoolTopics ?? '';
    difficulties = intake?.difficulties ?? '';
    goals = intake?.goals ?? '';
    upcomingExamDate = intake?.upcomingExamDate ?? '';
    upcomingExamNote = intake?.upcomingExamNote ?? '';
    materialLinks = intake?.materialLinks?.length ? intake.materialLinks.join('\n') : '';
    showKnown = false;
  });

  const effectiveGrade = $derived(grade?.trim() || intake?.grade?.trim() || null);
  const showBagrut = $derived(isBagrutGrade(effectiveGrade));

  const hasBagrut = $derived(showBagrut && intake?.bagrutUnits != null);
  const hasTopics = $derived(Boolean(intake?.schoolTopics?.trim()));
  const hasDifficulties = $derived(Boolean(intake?.difficulties?.trim()));
  const hasGoals = $derived(Boolean(intake?.goals?.trim()));
  const hasExam = $derived(
    Boolean(intake?.upcomingExamDate?.trim() || intake?.upcomingExamNote?.trim()),
  );
  const hasLinks = $derived(Boolean(intake?.materialLinks && intake.materialLinks.length > 0));

  const hasAnyKnown = $derived(
    hasBagrut || hasTopics || hasDifficulties || hasGoals || hasExam || hasLinks,
  );

  const hasCollapsedError = $derived(
    Boolean(
      (hasBagrut && errors.bagrutUnits) ||
      (hasTopics && errors.schoolTopics) ||
      (hasDifficulties && errors.difficulties) ||
      (hasGoals && errors.goals) ||
      (hasExam && (errors.upcomingExamDate || errors.upcomingExamNote)) ||
      (hasLinks && errors.materialLinks),
    ),
  );

  const expandedKnown = $derived(showKnown || hasCollapsedError);

  const recapSummary = $derived.by(() => {
    const parts: string[] = [];
    if (hasBagrut && intake?.bagrutUnits) parts.push(`${intake.bagrutUnits} יח״ל`);
    if (hasTopics && intake?.schoolTopics) parts.push(intake.schoolTopics);
    if (hasDifficulties) parts.push('קשיים שמורים');
    if (hasGoals) parts.push('מטרות שמורות');
    if (hasExam && intake?.upcomingExamDate) parts.push(`מבחן ב-${intake.upcomingExamDate}`);
    else if (hasExam) parts.push('פרטי מבחן שמורים');
    if (hasLinks && intake?.materialLinks) parts.push(`${intake.materialLinks.length} קישורים`);
    return parts.join(' · ');
  });
</script>

<fieldset class="who intake-fieldset" dir="rtl" {disabled}>
  <legend>כמה פרטים שיעזרו לנו להכין את השיעור</legend>

  {#if effectiveGrade}
    <input type="hidden" name="intake_grade" value={effectiveGrade} />
  {/if}

  {#if hasAnyKnown}
    <div class="picked-recap">
      <span class="recap-text">{recapSummary}</span>
      <button
        type="button"
        class="linkish"
        aria-expanded={expandedKnown}
        onclick={() => (showKnown = !showKnown)}
      >
        {expandedKnown ? 'סגירה' : 'עדכון פרטים'}
      </button>
    </div>
  {/if}

  {#if showBagrut && (!hasBagrut || expandedKnown)}
    <label for="{idPrefix}-bagrut-units">יחידות לימוד לבגרות <span class="optional">(לא חובה)</span></label>
    <select
      id="{idPrefix}-bagrut-units"
      name="intake_bagrut_units"
      bind:value={bagrutUnits}
      aria-invalid={!!errors.bagrutUnits}
      aria-describedby={errors.bagrutUnits ? `${idPrefix}-err-bagrut` : undefined}
    >
      <option value="">לא ידוע / טרם נקבע</option>
      <option value="3">3 יחידות</option>
      <option value="4">4 יחידות</option>
      <option value="5">5 יחידות</option>
    </select>
    {#if errors.bagrutUnits}
      <p class="field-error" id="{idPrefix}-err-bagrut">{errors.bagrutUnits}</p>
    {/if}
  {/if}

  {#if !hasTopics || expandedKnown}
    <label for="{idPrefix}-school-topics">מה לומדים עכשיו בבית הספר? <span class="optional">(לא חובה)</span></label>
    <textarea
      id="{idPrefix}-school-topics"
      name="intake_school_topics"
      maxlength="1000"
      bind:value={schoolTopics}
      placeholder="למשל: משוואות ריבועיות, פונקציות, גאומטריה אנליטית"
      aria-invalid={!!errors.schoolTopics}
      aria-describedby={errors.schoolTopics ? `${idPrefix}-err-topics` : undefined}
    ></textarea>
    {#if errors.schoolTopics}
      <p class="field-error" id="{idPrefix}-err-topics">{errors.schoolTopics}</p>
    {/if}
  {/if}

  {#if !hasDifficulties || expandedKnown}
    <label for="{idPrefix}-difficulties">במה הכי קשה או איפה נתקעים? <span class="optional">(לא חובה)</span></label>
    <textarea
      id="{idPrefix}-difficulties"
      name="intake_difficulties"
      maxlength="1000"
      bind:value={difficulties}
      placeholder="למשל: בעיות מילוליות, הוכחות, או נושא שפוספס"
      aria-invalid={!!errors.difficulties}
      aria-describedby={errors.difficulties ? `${idPrefix}-err-difficulties` : undefined}
    ></textarea>
    {#if errors.difficulties}
      <p class="field-error" id="{idPrefix}-err-difficulties">{errors.difficulties}</p>
    {/if}
  {/if}

  {#if !hasGoals || expandedKnown}
    <label for="{idPrefix}-goals">מה המטרה שלכם מהשיעורים? <span class="optional">(לא חובה)</span></label>
    <textarea
      id="{idPrefix}-goals"
      name="intake_goals"
      maxlength="1000"
      bind:value={goals}
      placeholder="למשל: להדביק פער, לשפר ציון במבחן, להתכונן לבגרות"
      aria-invalid={!!errors.goals}
      aria-describedby={errors.goals ? `${idPrefix}-err-goals` : undefined}
    ></textarea>
    {#if errors.goals}
      <p class="field-error" id="{idPrefix}-err-goals">{errors.goals}</p>
    {/if}
  {/if}

  {#if !hasExam || expandedKnown}
    <label for="{idPrefix}-exam-date">תאריך מבחן קרוב <span class="optional">(לא חובה)</span></label>
    <input
      id="{idPrefix}-exam-date"
      type="date"
      dir="ltr"
      name="intake_upcoming_exam_date"
      bind:value={upcomingExamDate}
      aria-invalid={!!errors.upcomingExamDate}
      aria-describedby={errors.upcomingExamDate ? `${idPrefix}-err-exam-date` : undefined}
    />
    {#if errors.upcomingExamDate}
      <p class="field-error" id="{idPrefix}-err-exam-date">{errors.upcomingExamDate}</p>
    {/if}

    <label for="{idPrefix}-exam-note">הערה על המבחן <span class="optional">(לא חובה)</span></label>
    <input
      id="{idPrefix}-exam-note"
      type="text"
      name="intake_upcoming_exam_note"
      maxlength="1000"
      bind:value={upcomingExamNote}
      placeholder="למשל: מבחן מחצית על פרקים 3–4"
      aria-invalid={!!errors.upcomingExamNote}
      aria-describedby={errors.upcomingExamNote ? `${idPrefix}-err-exam-note` : undefined}
    />
    {#if errors.upcomingExamNote}
      <p class="field-error" id="{idPrefix}-err-exam-note">{errors.upcomingExamNote}</p>
    {/if}
  {/if}
  {#if hasExam}
    {#key intake?.studentId}
      <div hidden={!expandedKnown}>
        <label class="clear-option"><input type="checkbox" name="intake_clear" value="exam" /> המבחן כבר עבר — למחוק את פרטי המבחן</label>
      </div>
    {/key}
  {/if}

  {#if !hasLinks || expandedKnown}

    <label for="{idPrefix}-material-links">קישורים לחומרים מ-Google Drive <span class="optional">(לא חובה)</span></label>
    <textarea
      id="{idPrefix}-material-links"
      name="intake_material_links"
      dir="ltr"
      bind:value={materialLinks}
      placeholder="https://drive.google.com/..."
      aria-invalid={!!errors.materialLinks}
      aria-describedby={errors.materialLinks ? `${idPrefix}-err-links` : `${idPrefix}-hint-links`}
    ></textarea>
    {#if errors.materialLinks}
      <p class="field-error" id="{idPrefix}-err-links">{errors.materialLinks}</p>
    {:else}
      <p class="field-hint" id="{idPrefix}-hint-links">
        אפשר לצרף עד 5 קישורים מ-Google Drive או Google Docs (קישור אחד בשורה).
      </p>
    {/if}
  {/if}
  {#if hasLinks}
    {#key intake?.studentId}
      <div hidden={!expandedKnown}>
        <label class="clear-option"><input type="checkbox" name="intake_clear" value="materialLinks" /> להסיר את הקישורים השמורים</label>
      </div>
    {/key}
  {/if}
</fieldset>

<style>
  .intake-fieldset {
    border: none;
    padding: 0;
    margin: 1.1rem 0 0.4rem;
  }

  .intake-fieldset legend {
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--text-primary);
    margin-bottom: 0.55rem;
    padding: 0;
  }

  .intake-fieldset label {
    display: block;
    font-size: 0.88rem;
    color: var(--text-primary);
    font-weight: 600;
    margin-bottom: 0.3rem;
    margin-top: 1rem;
  }

  .intake-fieldset .clear-option {
    font-weight: 400;
    font-size: 0.84rem;
    margin-top: 0.5rem;
  }

  .optional {
    color: var(--text-muted);
    font-weight: 400;
  }

  .intake-fieldset input,
  .intake-fieldset select,
  .intake-fieldset textarea {
    width: 100%;
    padding: 0.7rem 0.9rem;
    min-height: 48px;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--r-sm);
    font-size: 1rem;
    font-family: inherit;
    color: var(--text-primary);
    background: var(--bg-card);
    outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
  }

  .intake-fieldset textarea {
    resize: vertical;
    min-height: 80px;
  }

  .intake-fieldset input:focus,
  .intake-fieldset select:focus,
  .intake-fieldset textarea:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-dim);
  }

  .intake-fieldset input[aria-invalid='true'],
  .intake-fieldset select[aria-invalid='true'],
  .intake-fieldset textarea[aria-invalid='true'] {
    border-color: var(--danger);
  }

  .field-hint {
    font-size: 0.8rem;
    color: var(--text-muted);
    margin-top: 0.35rem;
    line-height: 1.5;
  }

  .field-error {
    font-size: 0.85rem;
    color: var(--danger);
    margin-top: 0.35rem;
    font-weight: 600;
  }

  .picked-recap {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    margin-top: 0.4rem;
    background: var(--bg-surface);
    border-radius: var(--r-sm);
    padding: 0.6rem 0.8rem;
    font-size: 0.88rem;
    color: var(--text-muted-strong);
  }

  .recap-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .linkish {
    background: none;
    border: none;
    padding: 0.4rem 0.2rem;
    min-height: 44px;
    min-width: 44px;
    font-family: inherit;
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--accent-deep);
    cursor: pointer;
    text-decoration: underline;
    flex: 0 0 auto;
  }

  .linkish:focus-visible {
    outline: 3px solid var(--accent-deep);
    outline-offset: 3px;
  }
</style>
