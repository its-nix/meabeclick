<script lang="ts">
  /**
   * The family's upcoming lessons, with the two things a family can do about
   * them without writing to the office: cancel, and move to another time.
   *
   * Reads GET /api/bookings and posts to the same route. What a viewer may do
   * is decided there — a child's session gets `canCancel`/`canMove: false` —
   * so this panel draws a button only when the row says so, and a child's
   * session is a read-only list with no extra rule here.
   *
   * Cancelling never promises money back: the policy is the owner's to
   * decide, so a lesson that was already paid is said to be "reviewed by the
   * office", and nothing more specific.
   */
  import { onMount, tick } from 'svelte';
  import Icon from '$lib/icons/Icon.svelte';
  import SectionCard from '$lib/components/family/SectionCard.svelte';
  import { lessonWhen } from '$lib/dates.ts';
  import { formatDateHe } from '$lib/family-format.ts';
  import { lessonPlace } from '$lib/lesson-mode.ts';
  import type { UpcomingBooking, CancelOutcome, MoveOutcome } from '$lib/server/booking-contracts.ts';

  type Slot = { start: string; end: string; dateLabel: string; timeLabel: string };

  let {
    children = [], groupByChild = false, title = 'השיעורים הקרובים', bookingHref = '/booking',
    contactHref = null, hidden = false, studentId, allowBooking = true, onChanged,
  }: {
    /** Every child on the account, so one with no lesson still gets a row and a way to book. */
    children?: { id: number; name: string }[];
    studentId?: number;
    allowBooking?: boolean;
    onChanged: () => Promise<void>;
    groupByChild?: boolean;
    title?: string;
    bookingHref?: string;
    /** A secondary way to reach the office, for what this panel does not do. */
    contactHref?: string | null;
    hidden?: boolean;
  } = $props();

  const MOVABLE_MINUTES = [45, 90, 135]; // what /api/availability can answer

  let bookings = $state<UpcomingBooking[] | null>(null);
  let loadFailed = $state(false);
  let notice = $state<{ kind: 'ok' | 'warn'; text: string } | null>(null);

  async function load(): Promise<void> {
    try {
      const res = await fetch('/api/bookings', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      bookings = ((await res.json()).bookings ?? []) as UpcomingBooking[];
      loadFailed = false;
    } catch {
      loadFailed = true;
    }
  }
  onMount(load);

  function when(start: string): { day: string; time: string } {
    const { date, time } = lessonWhen(start);
    return { day: formatDateHe(date), time };
  }

  const placeOf = (b: UpcomingBooking) => lessonPlace(b.mode === 'in-person' ? 'in_person' : b.mode, null);
  const durationText = (min: number) => `${min} דק׳`;

  const groups = $derived.by(() => {
    const list = (bookings ?? []).filter(b => studentId === undefined || b.studentId === studentId);
    if (!groupByChild) return [{ key: 'all', name: '', rows: list }];
    const byStudent = new Map<number, { key: string; name: string; rows: UpcomingBooking[] }>();
    for (const b of list) {
      const group = byStudent.get(b.studentId) ?? { key: `s${b.studentId}`, name: b.studentName, rows: [] };
      group.rows.push(b);
      byStudent.set(b.studentId, group);
    }
    return children.map(c => byStudent.get(c.id) ?? { key: `s${c.id}`, name: c.name, rows: [] });
  });
  const liveCount = $derived(groups.reduce((count, group) => count + group.rows.filter(b => b.status === 'confirmed').length, 0));

  async function refreshAfterChange(): Promise<void> {
    await load();
    try {
      await onChanged();
    } catch {
      notice = { kind: 'warn', text: 'רעננו את הדף כדי לראות את פרטי השיעור העדכניים.' };
    }
    await tick();
    document.getElementById('upcoming-notice')?.focus();
  }

  // ── cancel ──────────────────────────────────────────────────────────────
  let dialog: HTMLDialogElement | undefined = $state();
  let cancelling = $state<UpcomingBooking | null>(null);
  let cancelBusy = $state(false);
  let cancelOpener: HTMLElement | null = null;

  function askCancel(b: UpcomingBooking, event: Event): void {
    cancelOpener = event.currentTarget as HTMLElement;
    cancelling = b;
    dialog?.showModal();
  }
  function closeDialog(): void {
    dialog?.close();
    cancelling = null;
    cancelOpener?.focus();
  }

  const cancelFailure: Record<string, string> = {
    'not-found': 'לא מצאנו את השיעור הזה. ייתכן שכבר השתנה — רעננו את הרשימה.',
    'not-allowed': 'אי אפשר לבטל את השיעור הזה מכאן. אפשר לפנות אלינו בוואטסאפ.',
    'already-cancelled': 'השיעור כבר בוטל.',
    started: 'השיעור כבר התחיל או הסתיים, ולכן אי אפשר לבטל אותו.',
  };

  async function confirmCancel(): Promise<void> {
    const b = cancelling;
    if (!b || cancelBusy) return;
    cancelBusy = true;
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', bookingId: b.bookingId }),
      });
      const outcome = await res.json() as CancelOutcome;
      if (outcome.ok) {
        notice = {
          kind: 'ok',
          text: outcome.paidChargeIdsNeedingReview.length
            ? 'השיעור בוטל. התשלום עבורו ייבדק על ידי המשרד, ואנחנו נחזור אליכם.'
            : 'השיעור בוטל.',
        };
      } else {
        notice = { kind: 'warn', text: cancelFailure[outcome.reason] ?? 'משהו השתבש. נסו שוב בעוד רגע.' };
      }
    } catch {
      notice = { kind: 'warn', text: 'לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.' };
    } finally {
      cancelBusy = false;
      dialog?.close();
      cancelling = null;
    }
    await refreshAfterChange();
  }

  // ── move ────────────────────────────────────────────────────────────────
  let moving = $state<number | null>(null);
  let slots = $state<Slot[] | null>(null);
  let slotsFailed = $state(false);
  let picked = $state<Slot | null>(null);
  let moveBusy = $state(false);
  let moveError = $state('');

  let selectedDay = $state('');
  const slotDays = $derived([...new Set((slots ?? []).map(slot => slot.dateLabel))]);
  const daySlots = $derived((slots ?? []).filter(slot => slot.dateLabel === selectedDay));

  const canPickTime = (b: UpcomingBooking) => b.canMove && MOVABLE_MINUTES.includes(b.durationMin);

  async function loadSlots(b: UpcomingBooking): Promise<void> {
    slots = null;
    slotsFailed = false;
    picked = null;
    try {
      const res = await fetch(`/api/availability?bookingId=${b.bookingId}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      if (moving !== b.bookingId) return;
      slots = (data.slots ?? []) as Slot[];
      selectedDay = slots[0]?.dateLabel ?? '';
    } catch {
      if (moving === b.bookingId) slotsFailed = true;
    }
  }

  async function openMove(b: UpcomingBooking): Promise<void> {
    if (moving === b.bookingId) { moving = null; return; }
    moving = b.bookingId;
    picked = null;
    moveError = '';
    await loadSlots(b);
  }

  const moveFailure: Record<string, string> = {
    'not-found': 'לא מצאנו את השיעור הזה. רעננו את הרשימה ונסו שוב.',
    'not-allowed': 'אי אפשר להזיז את השיעור הזה מכאן. אפשר לפנות אלינו בוואטסאפ.',
    started: 'השיעור כבר התחיל, ולכן אי אפשר להזיז אותו.',
    cancelled: 'השיעור הזה בוטל, ולכן אי אפשר להזיז אותו.',
  };

  async function confirmMove(b: UpcomingBooking): Promise<void> {
    if (!picked || moveBusy) return;
    moveBusy = true;
    moveError = '';
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', bookingId: b.bookingId, newStart: picked.start }),
      });
      const outcome = await res.json() as MoveOutcome;
      if (outcome.ok) {
        const to = when(outcome.start);
        notice = { kind: 'ok', text: `השיעור הועבר ל${to.day} בשעה ${to.time}.` };
        moving = null;
        picked = null;
        await refreshAfterChange();
        return;
      }
      if (outcome.reason === 'slot-taken') {
        // The hour went to someone else while the family was choosing. Say so
        // and show a fresh list, rather than leave a dead button.
        moveError = 'המועד הזה כבר נתפס. בחרו מועד אחר מהרשימה המעודכנת.';
        picked = null;
        await loadSlots(b);
      } else {
        moveError = moveFailure[outcome.reason] ?? 'משהו השתבש. נסו שוב בעוד רגע.';
        await load();
      }
    } catch {
      moveError = 'לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.';
    } finally {
      moveBusy = false;
    }
  }
</script>

<SectionCard icon="calendar" {title} badge={bookings && liveCount ? `${liveCount} שיעורים` : ''} {hidden} class="upcoming-lessons">
  <div id="upcoming-notice" class="notice {notice?.kind ?? ''}" role="status" aria-live="polite" tabindex="-1" hidden={!notice}>
    {notice?.text ?? ''}
  </div>

  {#if bookings === null && !loadFailed}
    <p class="muted" aria-busy="true">טוענים את השיעורים הקרובים…</p>
  {:else if loadFailed}
    <div class="empty" role="alert">
      <p>לא הצלחנו לטעון את השיעורים הקרובים.</p>
      <button type="button" class="ghost" onclick={load}>לנסות שוב</button>
    </div>
  {:else}
    {#each groups as group (group.key)}
      <section class="group" aria-label={group.name ? `השיעורים של ${group.name}` : undefined}>
        {#if group.name}
          <div class="group-head">
            <h3>{group.name}</h3>
            <a class="book-link" href={bookingHref} aria-label={`קביעת שיעור עבור ${group.name}`}>
              <Icon name="booking" size={16} /> קביעת שיעור
            </a>
          </div>
        {/if}

        {#if group.rows.length === 0}
          <p class="muted">אין שיעורים קרובים{group.name ? ` ל${group.name}` : ''}.</p>
        {:else}
          <ul class="lessons">
            {#each group.rows as b (b.bookingId)}
              {@const t = when(b.start)}
              {@const place = placeOf(b)}
              <li class="lesson" class:cancelled={b.status === 'cancelled'} data-booking={b.bookingId}>
                <div class="head">
                  <strong class="day">{t.day}</strong>
                  <span class="time" dir="ltr">{t.time}</span>
                  {#if b.status === 'cancelled'}<span class="badge">בוטל</span>{/if}
                </div>
                <p class="meta">
                  {#if !groupByChild || !group.name}<span class="who">{b.studentName}</span>{/if}
                  <span>{b.teacherName ? `עם ${b.teacherName}` : 'מורה יוצמד בקרוב'}</span>
                  <span>{durationText(b.durationMin)}</span>
                  <span>
                    {place.label}{#if place.mode === 'in_person' && place.where} · {place.where}{/if}
                  </span>
                  {#if place.mode === 'in_person' && place.href && b.status === 'confirmed'}
                    <a class="map-link" href={place.href} target="_blank" rel="noopener">ניווט למשרד</a>
                  {/if}
                </p>

                {#if b.canCancel || b.canMove}
                  <div class="actions">
                    {#if b.canMove}
                      {#if canPickTime(b)}
                        <button type="button" class="ghost" disabled={moveBusy} aria-expanded={moving === b.bookingId}
                          onclick={() => openMove(b)}>שינוי מועד</button>
                      {:else}
                        <span class="muted small">להזזת השיעור הזה כתבו לנו בוואטסאפ.</span>
                      {/if}
                    {/if}
                    {#if b.canCancel}
                      <button type="button" class="ghost danger" disabled={moveBusy} onclick={(e) => askCancel(b, e)}>ביטול</button>
                    {/if}
                  </div>
                {/if}

                {#if moving === b.bookingId}
                  <div class="mover" role="group" aria-label="בחירת מועד חדש">
                    {#if moveError}<p class="move-error" role="alert">{moveError}</p>{/if}
                    {#if slotsFailed}
                      <p class="muted">לא הצלחנו לבדוק מועדים פנויים כרגע.</p>
                      <button type="button" class="ghost" onclick={() => loadSlots(b)}>לנסות שוב</button>
                    {:else if slots === null}
                      <p class="muted" aria-busy="true">בודקים מועדים פנויים…</p>
                    {:else if slots.length === 0}
                      <p class="muted">אין כרגע מועדים פנויים בשבוע הקרוב. אפשר לכתוב לנו בוואטסאפ.</p>
                    {:else}
                      <label class="slot-day">יום השיעור
                        <select bind:value={selectedDay} onchange={() => picked = null} disabled={moveBusy}>
                          {#each slotDays as day (day)}<option value={day}>{day}</option>{/each}
                        </select>
                      </label>
                      <div class="slot-row">
                        {#each daySlots as slot (slot.start)}
                          <button type="button" class="slot" aria-pressed={picked?.start === slot.start} disabled={moveBusy}
                            aria-label={`${slot.dateLabel} בשעה ${slot.timeLabel}`}
                            onclick={() => (picked = slot)}>{slot.timeLabel}</button>
                        {/each}
                      </div>
                      <div class="mover-actions">
                        <button type="button" class="primary" disabled={!picked || moveBusy}
                          onclick={() => confirmMove(b)}>{moveBusy ? 'מעבירים…' : 'אישור מועד חדש'}</button>
                        <button type="button" class="ghost" disabled={moveBusy} onclick={() => (moving = null)}>סגירה</button>
                      </div>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}

    {#if !groupByChild && allowBooking}
      <a class="book-link solo" href={bookingHref}><Icon name="booking" size={16} /> קביעת שיעור</a>
    {/if}
    {#if contactHref}
      <p class="secondary-contact">
        שאלה אחרת, או משהו שלא מופיע כאן? <a href={contactHref} target="_blank" rel="noopener">כתבו לנו בוואטסאפ</a>
      </p>
    {/if}
  {/if}
</SectionCard>

<dialog bind:this={dialog} class="confirm" aria-labelledby="cancel-title" oncancel={(event) => { if (cancelBusy) event.preventDefault(); }} onclose={() => { cancelling = null; }}>
  {#if cancelling}
    {@const t = when(cancelling.start)}
    <h2 id="cancel-title">לבטל את השיעור?</h2>
    <p><strong>{cancelling.studentName}</strong> · {t.day} בשעה {t.time}</p>
    <p class="policy">
      חיוב פתוח יבוטל. אם התשלום התקבל או דווח כשולם, המשרד יבדוק אותו ויחזור אליכם.
    </p>
    <div class="dialog-actions">
      <button type="button" class="primary danger-fill" onclick={confirmCancel} disabled={cancelBusy}>
        {cancelBusy ? 'מבטלים…' : 'כן, לבטל את השיעור'}
      </button>
      <button type="button" class="ghost" disabled={cancelBusy} onclick={closeDialog}>לא, להשאיר</button>
    </div>
  {/if}
</dialog>

<style>
  .notice { padding: 12px 16px; border-radius: var(--r-md); margin-bottom: 14px; font-weight: 600; outline-offset: 2px; }
  .notice[hidden] { display: none; }
  .notice.ok { background: var(--accent3-dim); color: var(--accent3-strong); border: 1px solid var(--accent3-strong); }
  .notice.warn { background: var(--warning-bg); color: var(--warning-text); border: 1px solid var(--warning-text); }
  .muted { color: var(--text-muted-strong); font-size: .9rem; margin: 0; }
  .small { font-size: .8125rem; }
  .empty { background: var(--bg-surface); border: 1px dashed var(--border); border-radius: var(--r-md); padding: 20px; text-align: center; }

  .group { margin-bottom: 20px; }
  .group-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
  .group-head h3 { font-size: 1rem; font-weight: 700; color: var(--text-primary); margin: 0; }
  .book-link { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; color: var(--accent-deep); font-weight: 700; text-decoration: none; }
  .book-link.solo { margin-top: 4px; }

  .lessons { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
  .lesson { background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 16px; min-width: 0; }
  .lesson.cancelled { background: var(--bg-base); }
  .lesson.cancelled .day, .lesson.cancelled .time { text-decoration: line-through; color: var(--text-muted-strong); }
  .head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .day { font-size: 1.0625rem; font-weight: 600; color: var(--text-primary); }
  .time { font-variant-numeric: tabular-nums; font-weight: 700; color: var(--text-primary); }
  .badge { font-size: .75rem; font-weight: 700; padding: 3px 10px; border-radius: var(--radius-pill); background: var(--bg-base); border: 1px solid var(--border-strong); color: var(--text-muted-strong); }
  .meta { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 6px 0 0; color: var(--text-muted-strong); font-size: .875rem; }
  .who { font-weight: 700; color: var(--text-primary); }
  .map-link { color: var(--accent-deep); font-weight: 700; }

  .actions, .mover-actions, .dialog-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
  button.ghost, button.primary {
    min-height: 44px; padding: 0 18px; border-radius: var(--radius-pill); font: inherit; font-size: .9rem; font-weight: 700; cursor: pointer;
  }
  button.ghost { background: transparent; border: 1.5px solid var(--action-fill); color: var(--text-primary); }
  button.ghost.danger { border-color: var(--danger-fill); color: var(--danger-text); }
  button.primary { background: var(--action-fill); border: 1.5px solid var(--action-fill); color: var(--action-text); }
  button.primary.danger-fill { background: var(--danger-fill); border-color: var(--danger-fill); }
  button:disabled { opacity: .6; cursor: default; }
  button:focus-visible, a:focus-visible, .notice:focus-visible { outline: 3px solid var(--accent-deep); outline-offset: 2px; }

  .mover { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--border); display: grid; gap: 12px; }
  .move-error { margin: 0; padding: 10px 14px; border-radius: var(--r-sm); background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--danger-text); font-weight: 600; }
  .slot-day { display: grid; gap: 6px; }
  select { min-height: 44px; padding-inline: 8px; color: inherit; font: inherit; }
  .slot-day { font-size: .875rem; font-weight: 700; color: var(--text-primary); }
  .slot-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .slot {
    min-width: 72px; min-height: 44px; padding: 0 14px; border-radius: var(--radius-pill); background: var(--bg-card);
    border: 1.5px solid var(--border-strong); color: var(--text-primary); font: inherit; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer;
  }
  .slot[aria-pressed='true'] { background: var(--action-fill); border-color: var(--action-fill); color: var(--action-text); }

  .secondary-contact { margin: 4px 0 0; font-size: .875rem; color: var(--text-muted-strong); }
  .secondary-contact a { color: var(--accent-deep); font-weight: 700; display: inline-block; min-height: 44px; line-height: 44px; }

  dialog.confirm {
    margin: auto; width: min(92vw, 440px); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 24px;
    background: var(--bg-card); color: var(--text-primary); box-sizing: border-box;
  }
  dialog.confirm::backdrop { background: rgba(15, 23, 42, .5); }
  dialog.confirm h2 { margin: 0 0 8px; font-size: 1.125rem; }
  dialog.confirm p { margin: 0 0 8px; }
  .policy { color: var(--text-muted-strong); font-size: .9rem; }
</style>
