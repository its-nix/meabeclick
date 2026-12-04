<script lang="ts">
  import '@fontsource-variable/heebo';
  import '$lib/styles/tokens.css';
  import '$lib/styles/interface.css';

  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import AnalyticsPreferences from '$lib/components/AnalyticsPreferences.svelte';
  import { analyticsPage, analyticsPath, recordingDocument, trackRageClicks, watchAnalyticsPreference } from '$lib/product-analytics';

  let { children, data } = $props();

  beforeNavigate(({ to, cancel, willUnload, type }) => {
    if (recordingDocument && to && !willUnload && to.url.href !== location.href) {
      cancel();
      if (type === 'popstate') location.replace(to.url.href);
      else location.assign(to.url.href);
    }
  });

  afterNavigate(({ to, type }) => {
    if (to) void analyticsPage(data.analyticsWebsiteId, to.url.pathname, type === 'enter');
  });

  onMount(() => {
    if (!data.analyticsWebsiteId) return;
    const stopClicks = trackRageClicks();
    const stopPreferences = watchAnalyticsPreference();
    return () => { stopClicks(); stopPreferences(); };
  });
</script>

{@render children()}
{#if data.analyticsWebsiteId && analyticsPath(page.url.pathname)}
  <AnalyticsPreferences bottomNavigation={page.url.pathname === '/app/parent'} />
{/if}
