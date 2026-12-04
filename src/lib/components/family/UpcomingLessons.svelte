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
  import LessonCancelDialog from './LessonCancelDialog.svelte';
  import LessonMovePicker from './LessonMovePicker.svelte';
  import Icon from '$lib/icons/Icon.svelte';
  import SectionCard from '$lib/components/family/SectionCard.svelte';
  import { lessonWhen } from '$lib/dates.ts';
  import { formatDateHe } from '$lib/family-format.ts';
  import { lessonPlace } from '$lib/lesson-mode.ts';
  import type { UpcomingBooking } from '$lib/server/booking-contracts.ts';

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

  let cancelDialog: LessonCancelDialog;

  // ── move ────────────────────────────────────────────────────────────────
  let moving = $state<number | null>(null);
  let moveBusy = $state(false);
  const canPickTime = (b: UpcomingBooking) => b.canMove && MOVABLE_MINUTES.includes(b.durationMin);

  async function moved(start: string) {
    const to = when(start);
    notice = { kind: 'ok', text: `השיעור הועבר ל${to.day} בשעה ${to.time}.` };
    moving = null;
    await refreshAfterChange();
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
            {#if allowBooking}
              <a class="book-link" href={bookingHref} aria-label={`קביעת שיעור עבור ${group.name}`}>
                <Icon name="booking" size={16} /> קביעת שיעור
              </a>
            {/if}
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
                          onclick={() => moving = moving === b.bookingId ? null : b.bookingId}>שינוי מועד</button>
                      {:else}
                        <span class="muted small">להזזת השיעור הזה כתבו לנו בוואטסאפ.</span>
                      {/if}
                    {/if}
                    {#if b.canCancel}
                      <button type="button" class="ghost danger" disabled={moveBusy} onclick={(e) => cancelDialog.askCancel(b, e)}>ביטול</button>
                    {/if}
                  </div>
                {/if}

                {#if moving === b.bookingId}
                  <LessonMovePicker booking={b} bind:busy={moveBusy} onMoved={moved}
                    onReload={load} onClose={() => moving = null} />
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

<LessonCancelDialog bind:this={cancelDialog} {when} onResult={async (result) => {
  notice = result;
  await refreshAfterChange();
}} />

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

  .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
  button.ghost {
    min-height: 44px; padding: 0 18px; border-radius: var(--radius-pill); font: inherit; font-size: .9rem; font-weight: 700; cursor: pointer;
  }
  button.ghost { background: transparent; border: 1.5px solid var(--action-fill); color: var(--text-primary); }
  button.ghost.danger { border-color: var(--danger-fill); color: var(--danger-text); }
  button:disabled { opacity: .6; cursor: default; }
  button:focus-visible, a:focus-visible, .notice:focus-visible { outline: 3px solid var(--accent-deep); outline-offset: 2px; }

  .secondary-contact { margin: 4px 0 0; font-size: .875rem; color: var(--text-muted-strong); }
  .secondary-contact a { color: var(--accent-deep); font-weight: 700; display: inline-block; min-height: 44px; line-height: 44px; }

</style>
