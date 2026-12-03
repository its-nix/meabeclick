<script lang="ts">
  import { page } from '$app/state';
  import StudentChatPopup from '$lib/components/student/StudentChatPopup.svelte';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
  // Both student pages supply the code only after checking the family session.
  const code = $derived(typeof page.data.code === 'string' ? page.data.code : undefined);
</script>

<div class="student-layout">
  {@render children()}
  {#if code}
    {#key code}
      <StudentChatPopup {code} openOnMount={page.url.searchParams.get('v') === 'ask'} />
    {/key}
  {/if}
</div>

<style>
  .student-layout { --student-chat-clearance: 56px; }
</style>
