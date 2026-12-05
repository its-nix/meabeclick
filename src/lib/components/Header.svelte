<script lang="ts">
  import Icon from '$lib/icons/Icon.svelte';
  import BrandMark from '$lib/components/BrandMark.svelte';
  import { TUTOR_PHONE, TUTOR_PHONE_DISPLAY } from '$lib/contact.ts';
  import { contactTutor } from '$lib/tutors.ts';
  import { track } from '$lib/marketing.ts';
  import { lockScroll } from '$lib/scroll-lock.ts';
  let sidebarOpen = $state(false);
  let sidebar: HTMLDialogElement | undefined;
  let menuButton: HTMLButtonElement | undefined;
  let myPageHref = $state<string | null>(null);

  function openSidebar() {
    sidebar?.showModal();
    sidebarOpen = true;
  }
  function closeSidebar() {
    sidebar?.close();
    sidebarOpen = false;
  }

  function scrollToSection(id: string) {
    closeSidebar();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Only a student who has already opened their personal link has a slug
  // saved. For everyone else the entry stays hidden — it would only lead
  // to "קישור לא תקין".
  $effect(() => {
    const savedSlug = localStorage.getItem('student_slug');
    if (savedSlug) myPageHref = '/portal?s=' + encodeURIComponent(savedSlug);
  });

  /* The returned release runs when the sidebar closes and when this header
     is destroyed — following one of the sidebar's links to another page
     destroys it while still open. See $lib/scroll-lock.ts. */
  $effect(() => {
    if (sidebarOpen) return lockScroll();
  });
</script>

<dialog class="sidebar" id="site-menu" data-analytics-block bind:this={sidebar} aria-labelledby="site-menu-title"
  onclose={() => { sidebarOpen = false; menuButton?.focus(); }}
  onclick={(event) => { if (event.target === sidebar) closeSidebar(); }}>

  <div class="sidebar-header">
    <span class="sidebar-title" id="site-menu-title">תפריט</span>
    <button class="sidebar-close" aria-label="סגירה" onclick={closeSidebar}>×</button>
  </div>
  <nav class="sidebar-nav">
    {#if myPageHref}
      <a href={myPageHref} class="sidebar-btn" style="text-decoration:none;display:block;text-align:right;"><Icon name="my-page" size={18} /> הדף שלי</a>
    {/if}
    <button class="sidebar-btn" onclick={() => scrollToSection('subjects')}><Icon name="subjects" size={18} /> תחומים</button>
    <button class="sidebar-btn" onclick={() => scrollToSection('features-showcase')}><Icon name="games" size={18} /> מה תקבלו</button>
    <button class="sidebar-btn" onclick={() => scrollToSection('testimonials')}><Icon name="message" size={18} /> המלצות</button>
    <button class="sidebar-btn" onclick={() => scrollToSection('pricing')}><Icon name="payments" size={18} /> תעריף</button>
    <button class="sidebar-btn" onclick={() => scrollToSection('how-it-works')}><Icon name="faq" size={18} /> איך זה עובד</button>
    <!-- The two dashboards sit together at the end, below the page sections. -->
    <a href="/portal" class="sidebar-btn" style="text-decoration:none;display:block;text-align:right;"><Icon name="portal" size={18} /> פורטל הורה ותלמיד/ה</a>
    <a href="/app/dashboard" class="sidebar-btn" style="text-decoration:none;display:block;text-align:right;"><Icon name="dashboard" size={18} /> לוח בקרה מורה</a>
  </nav>
  <div class="sidebar-contact">
    <div class="sidebar-contact-title">לפרטים נוספים - {contactTutor().name}</div>
    <a
      class="sidebar-contact-phone"
      href="tel:+{TUTOR_PHONE}"
      onclick={() => track('cta_click', { target: 'phone' })}
    >{TUTOR_PHONE_DISPLAY}</a>
  </div>
</dialog>

<section id="header">
  <div class="nav-inner">
    <button class="hamburger" bind:this={menuButton} aria-expanded={sidebarOpen} aria-controls="site-menu" aria-label="פתיחת תפריט" onclick={openSidebar}>
      <span></span>
      <span></span>
      <span></span>
    </button>

    <a href="#hero" class="nav-logo">
      <BrandMark height={36} href={null} label={null} />
      <span class="nav-brand">מאה בקליק</span>
    </a>

    <div class="nav-right">
      <a class="personal-entry" href="/portal">כניסה</a>
      <a class="nav-cta" href="/booking"><Icon name="booking" size={18} /> הזמנת שיעור</a>
    </div>
  </div>
</section>

<style>
  .personal-entry{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding-inline:12px;font-size:.875rem;font-weight:500;color:var(--text-primary)}

  /* ── NAV ───────────────────────────────────────────────────── */
  #header {
    position: sticky;
    top: 0;
    z-index: 1000;
    background: var(--nav-bg);
    backdrop-filter: blur(16px) saturate(160%);
    -webkit-backdrop-filter: blur(16px) saturate(160%);
    border-bottom: 1px solid var(--border);
  }

  .nav-inner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height:64px;height:auto;
    padding:10px 24px;
    max-width: 1080px;
    margin: 0 auto;
    position: relative;
  }

  /* Logo — absolutely centered */
  .nav-logo {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 10px;
    text-decoration: none;
    white-space: nowrap;
  }
  .nav-logo span { color: var(--accent); }
  .nav-brand { font-size:1rem; font-weight: 600; letter-spacing: 0.01em; color: var(--text-primary); }

  /* Hamburger button — right side (RTL start) */
  .hamburger {
    background: none;
    border: 1.5px solid var(--border);
    border-radius: var(--radius-pill);
    width: 44px;
    height: 44px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    cursor: pointer;
    transition: all 0.2s ease;
    flex-shrink: 0;
    z-index: 1;
  }
  .hamburger:hover {
    background: var(--accent-dim);
    border-color: var(--border-strong);
  }
  .hamburger span {
    display: block;
    width: 20px;
    height: 2px;
    background: var(--text-primary);
    border-radius: 2px;
    transition: all 0.3s ease;
  }

  /* Nav right — WhatsApp CTA */
  .nav-right {
    display: flex;
    align-items: center;
    z-index: 1;
  }

  .nav-cta {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    background:var(--action-fill);
    color:var(--action-text);
    font-family: var(--font-ui);
    font-size: 0.85rem;
    font-weight: 700;
    min-height:44px;padding:10px 16px;
    border-radius: var(--radius-pill);
    text-decoration: none;
    box-shadow:none;
    transition: all 0.22s ease;
  }
  .nav-cta:hover {
    opacity: 0.88;

    color:var(--action-text);
  }

  /* ── SIDEBAR ──────────────────────────────────────────────── */
  .sidebar::backdrop { background: rgb(0 0 0 / .35); }
  .sidebar:not([open]) { display: none; }

  .sidebar {
    position: fixed;
    top: 0;
    right: 0;
    width: min(320px, 90vw);
    height: 100%;
    max-height: 100dvh;
    max-width: none;
    margin: 0 0 0 auto;
    padding: 0;
    border: 0;
    overflow-y: auto;
    color: var(--text-primary);
    background: var(--bg-card);
    border-left: 1px solid var(--border);
    z-index: 1600;
    display: flex;
    flex-direction: column;
    box-shadow: -8px 0 32px var(--shadow-md);
  }


  .sidebar-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1.2rem 1.4rem;
    border-bottom: 1px solid var(--border);
  }
  .sidebar-title {
    font-weight: 700;
    font-size: 1rem;
    color: var(--text-primary);
  }
  .sidebar-close {
    background: var(--accent-dim);
    border: 1.5px solid var(--border-strong);
    color: var(--accent);
    width: 44px;
    height: 44px;
    border-radius: var(--radius-pill);
    font-size: 1.1rem;
    font-weight: 700;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s;
  }
  .sidebar-close:hover { background: var(--action-fill); color: white; }

  .sidebar-nav {
    display: flex;
    flex-direction: column;
    padding: 1.5rem 1.2rem;
    gap: 0.5rem;
    flex: 1;
  }

  .sidebar-btn {
    display: block;
    background: transparent;
    border: none;
    font-family: var(--font-ui);
    font-size: 1.05rem;
    font-weight: 600;
    color: var(--text-primary);
    text-align: right;
    padding: 0.75rem 1rem;
    border-radius: var(--radius-pill);
    cursor: pointer;
    transition: all 0.2s;
    width: 100%;
  }
  .sidebar-btn:hover {
    background: var(--accent-dim);
    color: var(--accent);
  }

  /* Replaced the WhatsApp booking button — the menu now points at the phone. */
  .sidebar-contact {
    margin: 0 1.2rem 2rem;
    padding: 0.9rem 1rem;
    text-align: center;
    background: var(--accent2-dim);
    border: 1.5px solid var(--accent2-strong);
    border-radius: 18px;
  }
  .sidebar-contact-title {
    font-size: 0.85rem;
    color: var(--text-muted);
    margin-bottom: 0.25rem;
  }
  .sidebar-contact-phone {
    display: inline-block;
    font-family: var(--font-ui);
    font-size: 1.15rem;
    font-weight: 700;
    color: var(--accent2-strong);
    text-decoration: none;
    direction: ltr;
  }
  .sidebar-contact-phone:hover { text-decoration: underline; }

  @media (max-width: 768px) {
    #header { position: sticky; }
  }

  @media (max-width: 480px) {
    .nav-cta { display: none; }
  }

  @media (max-width: 390px) {
    .nav-inner { padding: 0 0.75rem; }
  }
  :is(button, a):focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
</style>
