<script lang="ts">
  import type { SkillStatus } from '$lib/plan-status.ts';
  import { QUICK_ASSESSMENT, QUICK_LABEL } from '$lib/report/quick-assessment.ts';

  let { title, value = $bindable(), disabled }: {
    title: string; value?: SkillStatus | ''; disabled: boolean;
  } = $props();
  const choices = Object.keys(QUICK_ASSESSMENT) as (keyof typeof QUICK_ASSESSMENT)[];
  function quick(choice: keyof typeof QUICK_ASSESSMENT) {
    const status = QUICK_ASSESSMENT[choice];
    value = value === status ? '' : status;
  }
</script>

<div class="quick" role="group" aria-label="הבנה בשיעור: {title}">
  {#each choices as choice (choice)}
    <button type="button" class="quick-btn" {disabled}
      aria-pressed={value === QUICK_ASSESSMENT[choice]}
      onclick={() => quick(choice)}>{QUICK_LABEL[choice]}</button>
  {/each}
</div>

<style>
  .quick { display: flex; gap: 6px; flex-wrap: wrap; }
  .quick-btn {
    font-family: inherit; font-size: .82rem; font-weight: 700;
    min-height: 44px; padding: 0 12px;
    border: 1.5px solid var(--border-strong); border-radius: var(--radius-pill);
    background: var(--bg-card); color: var(--text-primary); cursor: pointer;
  }
  /* Pressed is said by the border weight and the check mark, not by hue alone. */
  .quick-btn[aria-pressed='true'] { border-color: var(--accent); border-width: 2.5px; color: var(--accent); }
  .quick-btn[aria-pressed='true']::before { content: '✓ '; }
  .quick-btn:disabled { opacity: .55; cursor: default; }
</style>
