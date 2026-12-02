<script lang="ts">
  import BrandMark from './BrandMark.svelte';

  let { href }: { href: string } = $props();
</script>

<a class="dashboard-brand" {href}>
  <BrandMark href={null} label={null} height={32} />
  <span>מאה בקליק</span>
</a>

<style>
  :global(.dashboard-header) {
    background: var(--nav-bg);
    border-block-end: 1px solid var(--border);
    backdrop-filter: blur(16px) saturate(160%);
  }
  .dashboard-brand {
    display: inline-flex;
    align-items: center;
    flex: none;
    min-block-size: 44px;
    gap: 6px;
    color: var(--text-primary);
    font-size: 1rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .dashboard-brand:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 600px) {
    .dashboard-brand { font-size: .875rem; gap: 4px; }
  }
</style>
