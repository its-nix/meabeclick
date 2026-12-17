<script lang="ts">
  /**
   * משוב — the public feedback form. It posts to POST /api/feedback, which
   * stores the message and files it as a PUBLIC GitHub issue after removing
   * phone numbers and emails. The privacy page says so; keep the two in step.
   *
   * The page switches on the HTTP status only, never on the error text:
   * 200 is the thank-you (the route also answers 200 when GitHub is down and
   * to a filled honeypot), 429 is the rate limit, anything else is a retry
   * message that keeps the visitor's text. The client enforces the same
   * limits as the route (2000 characters, not blank) because every attempt,
   * even a rejected one, spends the visitor's five-per-hour budget.
   *
   * It reuses LegalPage for the header, the reading column and the footer;
   * the form's own elements are plain <div>/<label> so that the shell's
   * prose rules (which target p, ul, h2) do not restyle them. The caution
   * box is the exception: it wants prose spacing and sets its own colour.
   */
  import { page } from '$app/state';
  import LegalPage from '$lib/components/LegalPage.svelte';

  const MESSAGE_MAX = 2000;

  // ?from=/booking pre-fills the page field, so a link from another page
  // says where the visitor was. Only a site path is accepted.
  const from = page.url.searchParams.get('from') ?? '';

  let message = $state('');
  let pagePath = $state(from.startsWith('/') ? from.split(/[?#]/, 1)[0].slice(0, 200) : '');
  let website = $state('');
  let sending = $state(false);
  let outcome = $state<'idle' | 'sent' | 'rate' | 'error'>('idle');

  const canSend = $derived(!sending && message.trim().length > 0);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!canSend) return;
    sending = true;
    outcome = 'idle';
    try {
      const path = pagePath.trim();
      const r = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          page: path.startsWith('/') ? path : undefined,
          website,
        }),
      });
      if (r.status === 200) {
        outcome = 'sent';
        message = '';
      } else if (r.status === 429) {
        outcome = 'rate';
      } else {
        outcome = 'error';
      }
    } catch {
      outcome = 'error';
    } finally {
      sending = false;
    }
  }
</script>

<LegalPage
  title="משוב"
  intro="מצאתם טעות באתר, משהו לא ברור, או יש לכם רעיון לשיפור? כתבו לנו כאן."
>
  <div class="caution">
    <p>
      <strong>לפני שכותבים:</strong> ההודעה מתפרסמת כפנייה <strong>ציבורית</strong>
      בגיטהאב (GitHub). אל תכתבו בה שמות, מספרי טלפון, כתובות דואר אלקטרוני או
      פרטים אישיים אחרים, שלכם או של אחרים. מספרי טלפון וכתובות דואר אלקטרוני
      מוסרים אוטומטית, אבל אי אפשר לסמוך על זה.
    </p>
    <p>
      הטופס לא אוסף שם או פרטי קשר, ולכן לא נוכל להשיב לכם כאן. לשאלות אישיות
      ולעניין שקשור לשיעורים כתבו אל
      <a href="mailto:mea.beclick@gmail.com">mea.beclick@gmail.com</a>. עוד על המידע
      ב<a href="/privacy">מדיניות הפרטיות</a>.
    </p>
  </div>

  <form onsubmit={submit}>
    <label for="feedback-message">ההודעה</label>
    <textarea
      id="feedback-message"
      name="message"
      rows="7"
      maxlength="2000"
      dir="auto"
      required
      aria-describedby="feedback-count"
      bind:value={message}
    ></textarea>
    <div class="count" id="feedback-count">{message.length} מתוך {MESSAGE_MAX}</div>

    <label for="feedback-page">באיזה עמוד זה קרה? (לא חובה)</label>
    <input
      id="feedback-page"
      name="page"
      type="text"
      dir="ltr"
      maxlength="200"
      placeholder="/booking"
      autocomplete="off"
      bind:value={pagePath}
    />

    <!-- Honeypot: hidden from sight, keyboard and screen readers. A bot that
         fills every field fills this one and the route drops the message. -->
    <div class="hp" aria-hidden="true">
      <label for="feedback-website">אתר</label>
      <input
        id="feedback-website"
        name="website"
        type="text"
        tabindex="-1"
        autocomplete="off"
        bind:value={website}
      />
    </div>

    <button type="submit" disabled={!canSend}>{sending ? 'שולחים…' : 'שליחה'}</button>

    <div class="result" role="status">
      {#if outcome === 'sent'}
        <span class="ok">תודה! קיבלנו את ההודעה.</span>
      {:else if outcome === 'rate'}
        <span class="bad">נסו שוב מאוחר יותר.</span>
      {:else if outcome === 'error'}
        <span class="bad">משהו השתבש ולא הצלחנו לשלוח. ההודעה נשארה כאן, נסו שוב בעוד רגע.</span>
      {/if}
    </div>
  </form>
</LegalPage>

<style>
  .caution {
    margin-top: 0.5rem;
    padding: 1rem 1.1rem;
    background: var(--warning-bg);
    border-radius: var(--r-md);
    color: var(--warning-text);
    line-height: 1.7;
  }
  /* Beats the shell's `.prose p` colour and spacing for these two lines. */
  .caution p { margin-top: 0; color: inherit; line-height: 1.7; }
  .caution p + p { margin-top: 0.6rem; }
  .caution a { text-decoration: underline; }

  form { margin-top: 1.5rem; }
  label {
    display: block;
    margin-top: 1.25rem;
    margin-bottom: 0.4rem;
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--text-primary);
  }
  textarea,
  input {
    display: block;
    box-sizing: border-box;
    width: 100%;
    font-family: inherit;
    font-size: 1rem;
    padding: 0.75rem;
    min-height: 44px;
    border: 1.5px solid var(--border-strong);
    border-radius: var(--r-sm);
    background: var(--bg-card);
    color: var(--text-primary);
  }
  textarea { resize: vertical; line-height: 1.6; }
  textarea:focus-visible,
  input:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .count {
    margin-top: 0.3rem;
    font-size: 0.85rem;
    color: var(--text-muted);
  }

  /* Not moved off-screen: in RTL, content pushed past the left edge adds a
     sideways scroll. Clipped to nothing in place instead. */
  .hp {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    opacity: 0;
    pointer-events: none;
  }

  button {
    display: block;
    width: 100%;
    margin-top: 1.5rem;
    min-height: 48px;
    padding: 0.8rem;
    background: var(--action-fill);
    color: var(--action-text);
    font-family: inherit;
    font-size: 1rem;
    font-weight: 700;
    border: none;
    border-radius: var(--radius-pill);
    cursor: pointer;
  }
  button:hover:not(:disabled) { background: var(--action-hover); }
  button:disabled { opacity: 0.55; cursor: default; }

  .result { margin-top: 1rem; min-height: 1.5rem; line-height: 1.6; }
  .ok { color: var(--success-fill); font-weight: 600; }
  .bad { color: var(--danger-text); font-weight: 600; }
</style>
