<script lang="ts">
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import Icon from '$lib/icons/Icon.svelte';
  import { appendMessage, removeMessage } from '$lib/chat-log.js';
  import { TUTOR_PHONE } from '$lib/contact.ts';
  import type { ChatMessage } from './AssistantChat.tsx';

  let { code }: { code: string } = $props();

  let dialog: HTMLDialogElement;
  let launcher: HTMLButtonElement;
  let started = $state(false);
  let open = $state(false);
  let viewportInset = $state(0);
  let contact = $state<{ tutorPhone?: string; subject?: string }>();
  const handoffHref = $derived(contact ? questionHandoff : undefined);

  let chat = $state<ChatMessage[]>([]);
  let messageId = 0;
  let sending = $state(false);

  // The API retains the same number of turns. Tell the learner when older
  // messages are no longer included in the assistant's context.
  const chatHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const REMEMBERED_TURNS = 6;
  let forgetNoted = false;

  function bubble(cls: ChatMessage['cls'], text: string, handoffQuestion?: string, retry?: string) {
    // appendMessage returns the LIST'S element, not the literal — `chat` is
    // $state, so mutating the literal would change the value without
    // re-rendering. See src/lib/chat-log.js.
    return appendMessage(chat, { id: String(++messageId), cls, text, handoffQuestion, retry });
  }

  async function loadContact() {
    // Use the same authorized portal data as the board for tutor handoffs.
    try {
      const response = await fetch(`/api/portal/${encodeURIComponent(code)}`, { cache: 'no-store' });
      if (response.ok) {
        const { tutorPhone, subject } = await response.json();
        contact = { tutorPhone, subject };
      }
    } catch {
      // Fall back to the default tutor once the lookup has failed.
    } finally {
      contact ??= {};
    }
  }

  function waLink(text: string): string {
    return `https://wa.me/${contact?.tutorPhone || TUTOR_PHONE}?text=${encodeURIComponent(text)}`;
  }

  function questionHandoff(question: string): string {
    return waLink(`היי! יש לי שאלה על ${contact?.subject || 'החומר'}: ${question}`);
  }

  function openChat() {
    if (dialog.open) return;
    if (!started) {
      started = true;
      void loadContact();
    }
    dialog.showModal();
    open = true;
  }

  function onClose() {
    if (dialog.open) return;
    open = false;
    launcher.focus({ preventScroll: true });
  }

  function openLegacyChat() {
    if (location.pathname === '/app/student' && new URLSearchParams(location.search).get('v') === 'ask') {
      openChat();
    }
  }

  // Native history handles the dashboard's shallow tab changes.
  afterNavigate(openLegacyChat);

  onMount(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateInset = () => {
      viewportInset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    };
    updateInset();
    viewport.addEventListener('resize', updateInset);
    viewport.addEventListener('scroll', updateInset);
    return () => {
      viewport.removeEventListener('resize', updateInset);
      viewport.removeEventListener('scroll', updateInset);
    };
  });

  function failureFor(status: number | null): { text: string; retry: boolean } {
    if (status === 429) {
      return { text: 'שאלתם הרבה שאלות ברצף. אפשר להמשיך בעוד כמה דקות.', retry: false };
    }
    if (status === 401 || status === 404) {
      return { text: 'החיבור לדף פג. רעננו את העמוד ונסו שוב.', retry: false };
    }
    if (status === 503 || status === 502) {
      return { text: 'העוזר לא זמין כרגע.', retry: true };
    }
    if (status === null) {
      // fetch itself rejected: no network, or the request was cut off.
      return { text: 'אין חיבור לרשת כרגע. בדקו את החיבור ונסו שוב.', retry: true };
    }
    return { text: 'לא התקבלה תשובה מהעוזר.', retry: true };
  }

  async function ask(text: string) {
    if (sending) return;

    const q = text.trim();
    if (!q) return;

    bubble('me', q);
    sending = true;
    const thinking = bubble('bot', '');

    let status: number | null = null;
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No pin: /api/ask authorizes from the family session now.
        body: JSON.stringify({ slug: code, question: q, history: chatHistory.slice(-REMEMBERED_TURNS) }),
      });
      status = r.status;
      const j = await r.json();
      if (!r.ok || !j.answer) throw new Error(j.error || 'no answer');
      thinking.text = j.answer;
      chatHistory.push({ role: 'user', content: q }, { role: 'assistant', content: j.answer });
      if (chatHistory.length > REMEMBERED_TURNS && !forgetNoted) {
        forgetNoted = true;
        bubble('sys', 'התחלנו שיחה חדשה — אני זוכר רק את השאלות האחרונות');
      }
    } catch {
      removeMessage(chat, thinking);
      const f = failureFor(status);
      bubble('sys', f.text, q, f.retry ? q : undefined);
    } finally {
      sending = false;
    }
  }

</script>

<svelte:window onpopstate={openLegacyChat} />

<button bind:this={launcher} class="chat-launcher" type="button" aria-label="פתיחת העוזר ללמידה"
  aria-haspopup="dialog" aria-controls="student-chat" aria-expanded={open} onclick={openChat}>
  <Icon name="message" size={24} />
</button>

<dialog bind:this={dialog} id="student-chat" class="chat-popup" aria-labelledby="student-chat-title"
  style:--viewport-inset="{viewportInset}px" onclose={onClose}>
  <header class="chat-heading">
    <h2 id="student-chat-title">עזרה בלמידה</h2>
    <button type="button" class="chat-close" aria-label="סגירת העוזר ללמידה" onclick={() => dialog.close()}>
      <Icon name="close" size={20} />
    </button>
  </header>
  {#if contact}
    <a class="chat-contact" target="_blank" rel="noopener" href={waLink('היי! יש לי שאלה על החומר:')}>
      <Icon name="whatsapp" size={16} /> למורה בוואטסאפ
    </a>
  {/if}

  {#if started}
    {#await import('./AssistantChat.svelte')}
      <p class="chat-loading" role="status">טוענים את השיחה…</p>
    {:then { default: AssistantChat }}
      <AssistantChat messages={$state.snapshot(chat)} {sending} onSend={ask} {handoffHref} />
    {:catch}
      <p class="chat-loading" role="alert">לא הצלחנו לטעון את השיחה. רעננו את הדף ונסו שוב.</p>
    {/await}
  {/if}
  <p class="chat-disclosure" id="chat-disclosure">התשובות ניתנות על ידי עוזר אוטומטי מבוסס בינה מלאכותית ועלולות לכלול טעויות.</p>
</dialog>

<style>
  .chat-launcher, .chat-popup {
    --chat-dock: calc(var(--bottom-nav-height, 80px) + max(12px, env(safe-area-inset-bottom)) + 8px);
    --chat-edge: max(16px, calc((100% - var(--content-width)) / 2 + 24px));
    position: fixed;
    inset-inline-end: var(--chat-edge);
  }

  .chat-launcher {
    z-index: 41;
    inset-block-end: var(--chat-dock);
    display: grid;
    place-items: center;
    inline-size: 48px;
    block-size: 48px;
    border: 0;
    border-radius: 50%;
    background: var(--action-fill);
    color: var(--action-text);
    box-shadow: 0 4px 12px var(--shadow-md);
    cursor: pointer;
  }
  .chat-launcher:hover { background: var(--action-hover); }

  .chat-popup {
    --chat-bottom: max(var(--chat-dock), calc(var(--viewport-inset) + 8px));
    --chat-top-clearance: max(12px, env(safe-area-inset-top));
    inset-block: auto var(--chat-bottom);
    inset-inline-start: auto;
    margin: 0;
    inline-size: min(432px, calc(100% - 2 * var(--chat-edge)));
    max-inline-size: none;
    block-size: min(34rem, calc(100dvh - var(--chat-bottom) - var(--chat-top-clearance)));
    max-block-size: none;
    padding: 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--r-lg);
    color: var(--text-primary);
    background: var(--bg-card);
    box-shadow: 0 12px 32px var(--shadow-md);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .chat-popup[open] { display: flex; flex-direction: column; }
  .chat-popup::backdrop { background: rgb(0 0 0 / .28); }
  .chat-popup :global(.assistant-chat-host) { min-block-size: 92px; }

  .chat-heading { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; }
  .chat-heading h2 { font-size: 1.125rem; line-height: 1.35; }
  .chat-close {
    flex: none;
    display: grid;
    place-items: center;
    inline-size: 44px;
    block-size: 44px;
    color: var(--text-primary);
    background: var(--control-bg);
    border: 1px solid var(--border);
    border-radius: 50%;
    cursor: pointer;
  }

  .chat-contact {
    display: inline-flex;
    flex: none;
    align-items: center;
    align-self: start;
    gap: 6px;
    min-block-size: 44px;
    color: var(--text-muted-strong);
    font-size: .8125rem;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .chat-contact:hover { color: var(--whatsapp-strong); }
  .chat-disclosure {
    margin-block-start: var(--space-2);
    color: var(--text-muted);
    font-size: .8125rem;
    line-height: 1.5;
  }
  :is(.chat-launcher, .chat-close):focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
</style>
