<script lang="ts">
  import { onMount } from 'svelte';
  import type { Root } from 'react-dom/client';
  import { mountAssistantChat, renderAssistantChat, type ChatProps } from './AssistantChat.tsx';

  let props: ChatProps = $props();
  let host: HTMLDivElement;
  let root = $state.raw<Root>();

  onMount(() => {
    const mounted = mountAssistantChat(host);
    root = mounted;
    return () => mounted.unmount();
  });

  $effect(() => {
    if (root) renderAssistantChat(root, { ...props });
  });
</script>

<div class="assistant-chat-host" bind:this={host}></div>

<style>
  .assistant-chat-host { display: flex; flex: 1; min-block-size: 0; }
</style>
