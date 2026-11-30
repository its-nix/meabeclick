<script lang="ts">
  import { onMount } from 'svelte';
  import type { UpcomingBooking, MoveOutcome } from '$lib/server/booking-contracts.ts';

  type Slot = { start: string; end: string; dateLabel: string; timeLabel: string };
  let { booking, busy = $bindable(false), onMoved, onClose, onReload }: {
    booking: UpcomingBooking;
    busy: boolean;
    onMoved: (start: string) => Promise<void>;
    onClose: () => void;
    onReload: () => Promise<void>;
  } = $props();

  let slots = $state<Slot[] | null>(null);
  let slotsFailed = $state(false);
  let picked = $state<Slot | null>(null);
  let moveError = $state('');

  let selectedDay = $state('');
  const slotDays = $derived([...new Set((slots ?? []).map(slot => slot.dateLabel))]);
  const daySlots = $derived((slots ?? []).filter(slot => slot.dateLabel === selectedDay));

  async function loadSlots(): Promise<void> {
    slots = null;
    slotsFailed = false;
    picked = null;
    try {
      const res = await fetch(`/api/availability?bookingId=${booking.bookingId}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      slots = (data.slots ?? []) as Slot[];
      selectedDay = slots[0]?.dateLabel ?? '';
    } catch {
      slotsFailed = true;
    }
  }

  onMount(loadSlots);

  const moveFailure: Record<string, string> = {
    'not-found': 'לא מצאנו את השיעור הזה. רעננו את הרשימה ונסו שוב.',
    'not-allowed': 'אי אפשר להזיז את השיעור הזה מכאן. אפשר לפנות אלינו בוואטסאפ.',
    started: 'השיעור כבר התחיל, ולכן אי אפשר להזיז אותו.',
    cancelled: 'השיעור הזה בוטל, ולכן אי אפשר להזיז אותו.',
  };

  async function confirmMove(): Promise<void> {
    if (!picked || busy) return;
    busy = true;
    moveError = '';
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', bookingId: booking.bookingId, newStart: picked.start }),
      });
      const outcome = await res.json() as MoveOutcome;
      if (outcome.ok) {
        await onMoved(outcome.start);
        return;
      }
      if (outcome.reason === 'slot-taken') {
        // The hour went to someone else while the family was choosing. Say so
        // and show a fresh list, rather than leave a dead button.
        moveError = 'המועד הזה כבר נתפס. בחרו מועד אחר מהרשימה המעודכנת.';
        picked = null;
        await loadSlots();
      } else {
        moveError = moveFailure[outcome.reason] ?? 'משהו השתבש. נסו שוב בעוד רגע.';
        await onReload();
      }
    } catch {
      moveError = 'לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="mover" role="group" aria-label="בחירת מועד חדש">
  {#if moveError}<p class="move-error" role="alert">{moveError}</p>{/if}
  {#if slotsFailed}
    <p class="muted">לא הצלחנו לבדוק מועדים פנויים כרגע.</p>
    <button type="button" class="ghost" onclick={loadSlots}>לנסות שוב</button>
  {:else if slots === null}
    <p class="muted" aria-busy="true">בודקים מועדים פנויים…</p>
  {:else if slots.length === 0}
    <p class="muted">אין כרגע מועדים פנויים בשבוע הקרוב. אפשר לכתוב לנו בוואטסאפ.</p>
  {:else}
    <label class="slot-day">יום השיעור
      <select bind:value={selectedDay} onchange={() => picked = null} disabled={busy}>
        {#each slotDays as day (day)}<option value={day}>{day}</option>{/each}
      </select>
    </label>
    <div class="slot-row">
      {#each daySlots as slot (slot.start)}
        <button type="button" class="slot" aria-pressed={picked?.start === slot.start} disabled={busy}
          aria-label={`${slot.dateLabel} בשעה ${slot.timeLabel}`}
          onclick={() => (picked = slot)}>{slot.timeLabel}</button>
      {/each}
    </div>
  {/if}
  <div class="mover-actions">
    {#if slots?.length && !slotsFailed}
      <button type="button" class="primary" disabled={!picked || busy}
        onclick={confirmMove}>{busy ? 'מעבירים…' : 'אישור מועד חדש'}</button>
    {/if}
    <button type="button" class="ghost" disabled={busy} onclick={onClose}>סגירה</button>
  </div>
</div>

<style>
  .muted { color: var(--text-muted-strong); font-size: .9rem; margin: 0; }
  .mover-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
  button.ghost, button.primary {
    min-height: 44px; padding: 0 18px; border-radius: var(--radius-pill); font: inherit; font-size: .9rem; font-weight: 700; cursor: pointer;
  }
  button.ghost { background: transparent; border: 1.5px solid var(--action-fill); color: var(--text-primary); }
  button.primary { background: var(--action-fill); border: 1.5px solid var(--action-fill); color: var(--action-text); }
  button:disabled { opacity: .6; cursor: default; }
  button:focus-visible { outline: 3px solid var(--accent-deep); outline-offset: 2px; }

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
</style>
