<script lang="ts">
  import type { UpcomingBooking, CancelOutcome } from '$lib/server/booking-contracts.ts';
  let { when, onResult }: {
    when: (start: string) => { day: string; time: string };
    onResult: (notice: { kind: 'ok' | 'warn'; text: string }) => Promise<void>;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let cancelling = $state<UpcomingBooking | null>(null);
  let cancelBusy = $state(false);
  let cancelOpener: HTMLElement | null = null;

  export function askCancel(b: UpcomingBooking, event: Event): void {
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
    let result: { kind: 'ok' | 'warn'; text: string };
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', bookingId: b.bookingId }),
      });
      const outcome = await res.json() as CancelOutcome;
      if (outcome.ok) {
        result = {
          kind: 'ok',
          text: outcome.paidChargeIdsNeedingReview.length
            ? 'השיעור בוטל. התשלום עבורו ייבדק על ידי המשרד, ואנחנו נחזור אליכם.'
            : 'השיעור בוטל.',
        };
      } else {
        result = { kind: 'warn', text: cancelFailure[outcome.reason] ?? 'משהו השתבש. נסו שוב בעוד רגע.' };
      }
    } catch {
      result = { kind: 'warn', text: 'לא הצלחנו להתחבר. בדקו את החיבור ונסו שוב.' };
    } finally {
      cancelBusy = false;
      dialog?.close();
      cancelling = null;
    }
    await onResult(result);
  }
</script>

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
  .dialog-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
  button.ghost, button.primary {
    min-height: 44px; padding: 0 18px; border-radius: var(--radius-pill); font: inherit; font-size: .9rem; font-weight: 700; cursor: pointer;
  }
  button.ghost { background: transparent; border: 1.5px solid var(--action-fill); color: var(--text-primary); }
  button.primary { background: var(--action-fill); border: 1.5px solid var(--action-fill); color: var(--action-text); }
  button.primary.danger-fill { background: var(--danger-fill); border-color: var(--danger-fill); }
  button:disabled { opacity: .6; cursor: default; }
  button:focus-visible { outline: 3px solid var(--accent-deep); outline-offset: 2px; }

  dialog.confirm {
    margin: auto; width: min(92vw, 440px); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 24px;
    background: var(--bg-card); color: var(--text-primary); box-sizing: border-box;
  }
  dialog.confirm::backdrop { background: rgba(15, 23, 42, .5); }
  dialog.confirm h2 { margin: 0 0 8px; font-size: 1.125rem; }
  dialog.confirm p { margin: 0 0 8px; }
  .policy { color: var(--text-muted-strong); font-size: .9rem; }
</style>
