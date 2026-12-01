<script lang="ts">
  let { titles, confirmed = $bindable(false), disabled }: {
    titles: string[]; confirmed: boolean; disabled: boolean;
  } = $props();
</script>

<p>בדיווח המקורי סומנו: {titles.join(' · ')}.
  הקישור בין הנושאים ליכולות לא נשמר. סמנו ברשימה את היכולות שנלמדו ואשרו את הבחירה לפני שמירת התיקון.</p>
<label class="skill-check"><input type="checkbox" bind:checked={confirmed} {disabled} /> בדקתי את בחירת היכולות לתיקון</label>
<style>
  .skill-check {
    display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;
    min-height: 44px; cursor: pointer;
  }
  input[type='checkbox'] { width: 20px; height: 20px; flex-shrink: 0; }
</style>
