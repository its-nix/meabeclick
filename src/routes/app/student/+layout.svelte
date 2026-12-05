<script lang="ts">
  import { page } from '$app/state';
  import StudentChatPopup from '$lib/components/student/StudentChatPopup.svelte';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
  // Both student pages supply the code only after checking the family session.
  const code = $derived(typeof page.data.code === 'string' ? page.data.code : undefined);
  const assistant = $derived(Boolean(code) && page.data.assistantEnabled === true);
</script>

<div class="student-layout" class:assistant-enabled={assistant}>
  {@render children()}
  {#if code && assistant}
    {#key code}
      <StudentChatPopup {code} />
    {/key}
  {/if}
</div>

<style>
  .student-layout { --student-chat-clearance: 0px; }
  .assistant-enabled { --student-chat-clearance: 56px; }
</style>
