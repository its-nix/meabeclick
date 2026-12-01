<script lang="ts">
  import type { LessonPlace } from '$lib/lesson-mode.ts';
  let { place }: { place?: LessonPlace } = $props();
</script>

{#if place?.mode}
  <div class="location">
    <span>{place.label}{place.mode === 'in_person' ? ' · ' + place.where : ''}</span>
    {#if place.href}
      <a href={place.href} target="_blank" rel="noopener">{place.mode === 'online' ? 'הצטרפות לשיעור' : 'ניווט למשרד'}</a>
    {/if}
  </div>
{/if}

<style>
  .location { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; font-size: .9rem; }
  a { display: inline-flex; align-items: center; min-height: 44px; color: var(--accent-deep); font-weight: 700; }
</style>
