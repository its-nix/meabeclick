<script lang="ts">
  import { preference, setPreference, type AnalyticsPreference } from '$lib/product-analytics';

  let selected = $state<AnalyticsPreference>('off');
  let { bottomNavigation = false } = $props<{ bottomNavigation?: boolean }>();
  let dialog: HTMLDialogElement;
  let adult = $state(false);
  let status = $state('');

  function show() {
    selected = preference();
    adult = false;
    status = '';
    dialog.showModal();
  }

  function save() {
    const previous = preference();
    if (!setPreference(selected)) {
      status = 'לא הצלחנו לשמור את ההגדרה בדפדפן הזה';
    } else if (previous !== preference()) {
      location.reload();
    } else {
      status = 'ההגדרה נשמרה';
    }
  }
</script>

<footer dir="rtl" data-analytics-block class:with-bottom-navigation={bottomNavigation}>
  <button class="settings" type="button" onclick={show}>הגדרות מדידת שימוש</button>
  <dialog bind:this={dialog} aria-label="הגדרות מדידת שימוש">
    <fieldset>
      <legend>הגדרות מדידת שימוש</legend>
      <p>מדידה עוזרת לנו למצוא בעיות באתר. הבחירה לא משפיעה על השימוש בשירות.</p>
      <label><input type="radio" bind:group={selected} value="off" /> ללא מדידה</label>
      <label><input type="radio" bind:group={selected} value="events" /> מדידת פעולות ותקלות</label>
      <label><input type="radio" bind:group={selected} value="replay" /> מדידה וגם הקלטה מוסווית ומפת לחיצות בדף הבית</label>
      {#if selected !== 'off'}
        <label><input type="checkbox" bind:checked={adult} /> אני בגיר/ה ומשתמש/ת באתר עבור עצמי או כחשבון הורה</label>
      {/if}
      <button type="button" onclick={save} disabled={selected !== 'off' && !adult}>שמירה</button>
      <button type="button" onclick={() => dialog.close()}>סגירה</button>
      {#if status}<span role="status">{status}</span>{/if}
    </fieldset>
  </dialog>
</footer>

<style>
  footer { margin: 1rem auto; padding-inline: 1rem; max-width: 42rem; }
  .with-bottom-navigation { padding-bottom: calc(5rem + env(safe-area-inset-bottom, 0px)); }
  dialog { width: min(30rem, calc(100% - 2rem)); border: 0; border-radius: .75rem; padding: 1.25rem; background: var(--surface, white); color: var(--text-primary, #141414); }
  dialog::backdrop { background: rgb(0 0 0 / .45); }
  fieldset { border: 0; padding: 0; margin: 0; }
  legend { font-weight: 700; }
  label { display: block; padding-block: .35rem; }
  button { margin-inline-end: .75rem; min-height: 2.75rem; }
  .settings { text-decoration: underline; }
</style>
