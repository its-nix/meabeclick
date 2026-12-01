<script lang="ts">
  import LessonLocation from '$lib/components/family/LessonLocation.svelte';
  import UpcomingLessons from '$lib/components/family/UpcomingLessons.svelte';
  import type { LessonPlace } from '$lib/lesson-mode.ts';
  import ConnectGoogle from '$lib/components/ConnectGoogle.svelte';
  import { GRADE_LABEL } from '$lib/homework-grade.ts';
  import type { FamilyLesson } from '$lib/family-lesson.ts';
  import { homeworkProblems } from '$lib/homework-display.ts';
  import { TUTOR_PHONE, PAYBOX_LINK } from '$lib/contact.ts';
  import { formatAgorot } from '$lib/plans.ts';
  import Icon from '$lib/icons/Icon.svelte';
  import BottomNav, { type NavItem } from '$lib/components/BottomNav.svelte';
  import ProgressSection from '$lib/components/family/ProgressSection.svelte';
  import LessonLog from '$lib/components/family/LessonLog.svelte';
  import PaymentsSection from '$lib/components/family/PaymentsSection.svelte';
  import { progressWords as wordsFor, type Balance, type Charge } from '$lib/family-format.ts';
  /**
   * The student's own board.
   *
   * Guarded in +page.server.ts, which resolves the student from the family
   * session. There is no gate here any more: this page used to read a code
   * from `?s=` or localStorage plus a pin from `student_pin_<code>`, and
   * refused anything under four characters with `צריך 4 ספרות` — a rule
   * inherited from the retired 4-digit PIN model, which locked out every
   * family whose password was not four digits.
   */
  import { onMount, tick } from 'svelte';
  import type { ProgressFacts } from '$lib/progress-facts.ts';
  import { appendMessage, removeMessage } from '$lib/chat-log.js';
  import MathText from '$lib/math/MathText.svelte';
  import FormulaText from '$lib/components/FormulaText.svelte';
  import { israelToday } from '$lib/dates.ts';
  import { STUDENT_GAMES_PATH } from '$lib/native-links.ts';
  import { firstName } from '$lib/names.ts';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

  type View = 'loading' | 'app' | 'error';

  interface HwItem {
    id?: number; task: string; assigned?: string | null; skill?: string | null; due?: string | null;
    /* Two stages, because they are different claims: the student says they
       finished it, and someone judged it. One flag cannot say "I did it and
       nobody has looked yet", which is where homework spends most of its
       life. */
    submitted: boolean; graded: boolean;
    grade?: 'ok' | 'partial' | 'redo' | null;
    [k: string]: unknown;
  }
  type LessonItem = FamilyLesson;
  interface StudentData {
    name: string; emoji?: string; subject?: string; level?: string; tutor?: string; tutorPhone?: string;
    nextLesson?: { date?: string; time?: string; type?: string; place?: LessonPlace } | null;
    /* Computed by the server (see src/lib/server/progress.ts), not a
       hand-typed integer — that one was 0 for every student, forever. */
    progress?: ProgressFacts;
    progressNote?: string;
    homework?: HwItem[]; lessons?: LessonItem[];
    /* Only sent when this student is the payer of record (pays for themselves). */
    charges?: Charge[];
    balance?: Balance | null;
  }
  interface ChatMsg {
    cls: 'me' | 'bot' | 'sys'; text: string; wa?: string;
    /** The question to send again, when trying again could plausibly
     *  work. Absent on failures where retrying cannot help — a rate
     *  limit, or a session that has lapsed. */
    retry?: string;
  }

  let view = $state<View>('loading');
  const code = $derived(data.code);

  let DATA = $state<StudentData | null>(null);
  let loadError = $state('');
  /**
   * Which destination is showing. Mirrored into `?v=` so the phone's back
   * button moves between sections instead of leaving the board entirely —
   * the difference between a set of tabs and something that behaves like an
   * app. Plain history.pushState rather than goto(): switching section needs
   * no server round-trip, and re-running the load function to change a tab
   * would throw away the portal data already fetched on mount.
   */
  const CHILD_NAV: NavItem[] = [
    { id: 'home',  label: 'בית',        icon: 'portal' },
    { id: 'hw',    label: 'שיעורי בית',  icon: 'homework' },
    { id: 'games', label: 'משחקים',      icon: 'games', href: STUDENT_GAMES_PATH },
    { id: 'ask',   label: 'שאלה',        icon: 'message' },
  ];
  /* An adult learning for themselves is student AND payer: their one home
     also carries what the parent view gives a parent. Games and questions
     move to tiles on the home so four destinations still fit a phone. */
  const SELF_NAV: NavItem[] = [
    { id: 'home',     label: 'בית',        icon: 'portal' },
    { id: 'hw',       label: 'שיעורי בית',  icon: 'homework' },
    { id: 'progress', label: 'התקדמות',    icon: 'progress' },
    { id: 'payments', label: 'תשלומים',    icon: 'payments' },
  ];
  const NAV_ITEMS = $derived(data.isSelf ? SELF_NAV : CHILD_NAV);
  const VIEW_IDS = $derived([...CHILD_NAV.map(i => i.id), ...(data.isSelf ? ['progress', 'payments'] : [])]);

  let activeView = $state('home');
  /** Hides the nav while the question composer has focus, so the keyboard
   *  and the bar do not stack on a phone. */
  let composing = $state(false);

  function readViewFromUrl(): string {
    if (typeof location === 'undefined') return 'home';
    const v = new URLSearchParams(location.search).get('v');
    return v && VIEW_IDS.includes(v) ? v : 'home';
  }

  function selectView(id: string, push = true): void {
    activeView = id;
    if (!push || typeof window === 'undefined') return;
    // `?s=` must survive: the server load redirects to the canonical URL
    // when the student code is missing, which would bounce every switch.
    const url = new URL(location.href);
    url.searchParams.set('v', id);
    history.pushState({ v: id }, '', url);
    tick().then(() => {
      document.getElementById('student-content')?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  }

  let chat = $state<ChatMsg[]>([]);
  let question = $state('');
  let sending = $state(false);
  let chatEl: HTMLDivElement | undefined = $state();

  function fmtDate(s?: string | null): string {
    if (!s) return '';
    const d = new Date(s + 'T00:00:00');
    return isNaN(d.getTime()) ? s : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function waLink(text: string): string {
    const phone = DATA?.tutorPhone || TUTOR_PHONE;
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  }

  onMount(() => {
    activeView = readViewFromUrl();
    const onPop = () => { activeView = readViewFromUrl(); };
    addEventListener('popstate', onPop);
    load();
    return () => removeEventListener('popstate', onPop);
  });

  async function load(showLoading = true) {
    if (showLoading) view = 'loading';
    loadError = '';
    try {
      const r = await fetch(`/api/portal/${encodeURIComponent(code)}`, { cache: 'no-store' });
      /* The server load already proved this session may open this student,
         so a 401 here means the session lapsed between the page render and
         this fetch. Send them to the door rather than inventing a gate. */
      if (r.status === 401) {
        location.href = '/portal';
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as StudentData;
      DATA = d;
      document.title = `הדף של ${d.name} — מאה בקליק`;
      view = 'app';
    } catch {
      loadError = 'לא הצלחתי לטעון את הדף.';
      view = 'error';
    }
  }

  /* What the figure counts, said in words. Skills when the plan has
     anything assessed — that is the only thing here measuring
     understanding — and otherwise homework handed in, which is effort and
     is labelled as effort rather than dressed up as progress. */
  const progressTitle = $derived(
    DATA?.progress?.kind === 'skills' ? 'ההתקדמות שלי' : 'שיעורי הבית שלי',
  );
  const progressLabel = $derived(
    DATA?.progress?.kind === 'skills' ? 'יכולות' : 'הוגשו',
  );
  const progressWords = $derived(wordsFor(DATA?.progress, 'learner'));

  /** Still open means not handed in. A graded task is finished either way. */
  const hwOpen = $derived((DATA?.homework ?? []).filter(h => !h.submitted && !h.graded).length);
  const writtenHomework = $derived(DATA?.homework ?? []);
  /* A homework row made for a delivered Google Doc is shown through its Doc
     card (link + the same "finished" button), not as a written task. */
  const nativeIds = $derived(new Set(data.nativeHomeworkIds));
  const writtenTasks = $derived(writtenHomework.filter(h => h.id == null || !nativeIds.has(h.id)));
  const writtenSubmitted = $derived(writtenHomework.filter(h => h.submitted || h.graded).length);
  const today = israelToday();
  /* What the home card says about money. Owing nothing yet but having a
     lesson booked is "planned", not a bare ₪0 that reads as nothing happening. */
  const owedFigure = $derived(!DATA?.balance ? 0 : DATA.balance.dueAgorot > 0 || !DATA.balance.upcomingAgorot ? DATA.balance.dueAgorot : DATA.balance.upcomingAgorot);
  const owedLabel = $derived(DATA?.balance && !DATA.balance.dueAgorot && DATA.balance.upcomingAgorot ? 'מתוכנן קדימה' : 'לתשלום עכשיו');
  /** Booking is the payer's: a parent's board and a self-learner's home. */
  const canBook = $derived(data.canSeeParentView || data.isSelf);

  function hwStatus(h: HwItem): { cls: string; label: string } {
    /* Three states, not two, and the middle one is the point: a child who
       did the work gets to see that it counted before anyone has marked it.
       Status is never colour alone — every one of these carries its own
       words. */
    if (h.graded) return { cls: `graded ${h.grade ?? ''}`, label: h.grade ? GRADE_LABEL[h.grade] : 'נבדק' };
    if (h.submitted) return { cls: 'submitted', label: 'הוגש — ממתין לבדיקה' };
    if (h.due && h.due < today) return { cls: 'late', label: 'באיחור' };
    return { cls: 'open', label: 'פתוח' };
  }

  /** The child saying they finished it. Never a grade — that is the tutor's. */
  let hwBusy = $state<number | null>(null);
  let hwError = $state('');

  async function toggleSubmitted(h: HwItem) {
    if (h.id == null || h.graded || hwBusy !== null) return;   // graded work is settled
    hwBusy = h.id;
    hwError = '';
    try {
      const r = await fetch(`/api/portal/${encodeURIComponent(code)}/homework`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: h.id, submitted: !h.submitted }),
      });
      if (!r.ok) throw new Error(String(r.status));

      /* Apply what the SERVER says, not what we asked for — saving is never
         optimistic here. Patching the rows in place rather than calling
         load(), which flips the whole board back to its spinner and would
         make a tick feel like a page reload. */
      const { homework, progress } = await r.json() as {
        homework: { id: number; submitted: boolean; graded: boolean }[];
        progress: StudentData['progress'];
      };
      const byId = new Map(homework.map(x => [x.id, x]));
      if (DATA?.homework) {
        DATA.homework = DATA.homework.filter(item => item.id == null || byId.has(item.id)).map(item =>
          item.id != null && byId.has(item.id) ? { ...item, ...byId.get(item.id)! } : item);
      }
      /* And the figure derived from it, or the page would show two numbers
         about the same child that disagree. */
      if (DATA) DATA.progress = progress;
    } catch {
      hwError = 'לא הצלחנו לשמור. נסו שוב.';
    } finally {
      hwBusy = null;
    }
  }

  /** Named chatHistory, not history: a local `history` shadows
   *  window.history, which silently broke the back-button wiring below —
   *  `typeof history === 'undefined'` was testing an array that always
   *  exists, so the guard never guarded anything. */
  const chatHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  /** What /api/ask reads of the conversation — MAX_HISTORY_TURNS there, and
   *  a test holds the two equal. Beyond it the assistant has forgotten the
   *  start of the chat, and the child is told so once (forgetNoted), rather
   *  than finding out when a follow-up makes no sense. */
  const REMEMBERED_TURNS = 6;
  let forgetNoted = false;

  function bubble(cls: ChatMsg['cls'], text: string, wa?: string, retry?: string) {
    // appendMessage returns the LIST'S element, not the literal — `chat` is
    // $state, so mutating the literal would change the value without
    // re-rendering. See src/lib/chat-log.js.
    const msg = appendMessage(chat, { cls, text, wa, retry } as ChatMsg);
    tick().then(() => { if (chatEl) chatEl.scrollTop = chatEl.scrollHeight; });
    return msg;
  }

  /**
   * Leaves the portal and clears the family session.
   *
   * The session cookie lasts six months, and this board is opened on a
   * phone or a shared family laptop from a link in WhatsApp — so without
   * this the only way out was clearing browser cookies. The parent portal
   * has had this since it was built; the student board never did.
   *
   * Navigates with location.href rather than goto() so the whole document
   * reloads: nothing about the previous student may survive in memory on a
   * device the next person picks up.
   */
  let signingOut = $state(false);
  let logoutError = $state('');
  async function signOut() {
    if (signingOut) return;
    signingOut = true;
    logoutError = '';
    try {
      const response = await fetch('/api/family', { method: 'DELETE' });
      if (!response.ok) throw new Error('sign-out');
      location.href = '/';
    } catch {
      logoutError = 'לא הצלחנו לצאת מהחשבון. נסו שוב.';
      signingOut = false;
    }
  }

  /**
   * What to tell a child when the answer does not come.
   *
   * Every failure used to collapse into one sentence and a WhatsApp link.
   * They are not the same event and they do not have the same remedy: too
   * many questions in a row is a wait, an unconfigured engine is the
   * tutor's problem and not theirs, and a dropped connection is worth
   * simply trying again. A child told "I could not answer" for all three
   * learns that the box is unreliable, which is the one reading we can
   * definitely avoid.
   *
   * `retry` decides whether trying the same question again could plausibly
   * work. Offering retry on a 429 would invite them to make it worse.
   */
  function failureFor(status: number | null): { text: string; retry: boolean } {
    if (status === 429) {
      return { text: 'שאלתם הרבה שאלות ברצף 🙂 אפשר להמשיך עוד כמה דקות — או לשאול את המורה עכשיו:', retry: false };
    }
    if (status === 401 || status === 404) {
      return { text: 'נראה שהחיבור לדף פג. רעננו את העמוד ונסו שוב, או פנו למורה:', retry: false };
    }
    if (status === 503 || status === 502) {
      return { text: 'העוזר לא זמין כרגע — זו תקלה אצלנו, לא אצלכם. אפשר לשאול את המורה עכשיו:', retry: true };
    }
    if (status === null) {
      // fetch itself rejected: no network, or the request was cut off.
      return { text: 'אין חיבור לרשת כרגע 📡 בדקו את החיבור ונסו שוב:', retry: true };
    }
    return { text: 'העוזר לא הצליח לענות כרגע 😕 אפשר לשלוח את השאלה ישירות למורה:', retry: true };
  }

  async function ask(text?: string) {
    /* The guard the disabled button does not provide. `disabled` stops the
       BUTTON, and Enter does not go through the button — so retyping while
       a request was in flight fired a second one. Measured in a browser:
       two concurrent /api/ask calls and three user bubbles for two
       questions. */
    if (sending) return;

    const q = (text ?? question).trim();
    if (!q || !DATA || !code) return;

    bubble('me', q);
    question = '';
    sending = true;
    const thinking = bubble('bot', '⋯');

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
      bubble('sys', f.text, waLink(`היי! יש לי שאלה על ${DATA.subject || 'החומר'}: ${q}`), f.retry ? q : undefined);
    } finally {
      sending = false;
    }
  }

  function onQKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') ask();
  }

  /** A first-day board has no lessons and no homework. Saying so
   *  beats three separate "empty" messages, one of which used to be a
   *  celebration emoji aimed at a child who had just enrolled. */
  const isDayOne = $derived(!!DATA
    && !(DATA.homework ?? []).length
    && !(DATA.lessons ?? []).filter(l => !l.upcoming).length);
</script>

<svelte:head>
  <title>הדף שלי — מאה בקליק</title>
</svelte:head>

<main class="wrap" id="student-content" tabindex="-1">
  <!-- Outside the {#if} so the loading and error views are branded too, and
       above .hero rather than inside it: the hero fills with --accent, which
       is the mark's own ink colour. -->
  <!-- The sign-out is page chrome, not part of the board, so it is NOT
       behind `view === 'app'`. Two reasons: `view` only becomes 'app' after
       onMount, so a guarded button would be missing from the server-rendered
       page entirely; and if the board fails to load, being able to leave the
       session matters more, not less. -->
  <header class="app-bar">
    <span class="who">
      <span class="who-avatar">{DATA?.emoji || '🎓'}</span>
      <span class="who-name">{DATA ? `היי ${firstName(DATA.name)}!` : 'הדף שלי'}</span>
    </span>
    <button class="sign-out" onclick={signOut} disabled={signingOut}>{signingOut ? 'יוצאים…' : 'יציאה'}</button>
      {#if logoutError}<p class="logout-error" role="alert">{logoutError}</p>{/if}
  </header>

  <ConnectGoogle enabled={data.googleEnabled} linked={data.googleLinked} />

  {#if view === 'app' && DATA}
    <div id="app">
      {#if activeView === 'home'}
        <div class="student-page-heading"><p class="eyebrow">הלמידה שלך, בקצב שלך</p><h1>היום שלי</h1></div>
        {#if hwOpen > 0}
          <article class="continue-card">
            <p class="eyebrow">ממשיכים מכאן</p>
            <h2>התרגול הבא שלך</h2>
            <p>{hwOpen === 1 ? 'משימה אחת מחכה לך' : `${hwOpen} משימות מחכות לך`}</p>
            <button class="continue-action" type="button" onclick={() => selectView('hw')}>לשיעורי הבית <span aria-hidden="true">←</span></button>
          </article>
        {/if}

        <div class="next">
          <span class="next-symbol"><Icon name="calendar" size={22} /></span>
          <div><span class="next-label">השיעור הבא</span>
          {#if DATA.nextLesson?.date}
            <strong>{fmtDate(DATA.nextLesson.date)}</strong>
            <span class="next-meta">{DATA.nextLesson.time ? 'בשעה ' + DATA.nextLesson.time : ''}{DATA.nextLesson.type ? ' · ' + DATA.nextLesson.type : ''}</span>
            <LessonLocation place={DATA.nextLesson.place} />
          {:else}<strong>נקבע יחד בקרוב</strong>{/if}</div>
        </div>

        <UpcomingLessons studentId={data.studentId} allowBooking={canBook} contactHref={canBook ? waLink('היי, יש לי שאלה על השיעור') : null}
          onChanged={() => load(false)} />

        {#if isDayOne}
          <div class="dayone"><div class="dayone-title">הכל מוכן לשיעור הראשון</div><p class="dayone-sub">אחרי השיעור יופיעו כאן הסיכום ומשחקי התרגול.</p>{#if canBook && !data.isSelf}<a class="backlink" href="/booking"><Icon name="booking" size={17} /> הזמנת שיעור</a>{/if}</div>
        {:else}
          {#if DATA.progress?.total}
            {#if data.isSelf}
              <button type="button" class="student-progress as-link" onclick={() => selectView('progress')}><Icon name="progress" size={20} /><p>{progressWords}</p><span aria-hidden="true">←</span></button>
            {:else}
              <div class="student-progress"><Icon name="progress" size={20} /><p>{progressWords}</p></div>
            {/if}
          {/if}
          {#if !data.isSelf && (DATA.lessons ?? []).length}
            <details class="recent-lessons"><summary>שיעורים אחרונים <span>{(DATA.lessons ?? []).length}</span></summary>
              {#each DATA.lessons ?? [] as l}
                <article class="lesson-row"><div class="card-title">{l.topic}</div><div class="card-meta">{l.upcoming ? 'לקראת השיעור · ' : ''}{fmtDate(l.date)}</div>
                  {#if l.summary}<p class="card-body">{l.summary}</p>{/if}
                </article>
              {/each}
            </details>
          {/if}
        {/if}

        {#if data.isSelf}
          {#if DATA.balance}
            <!-- Money status stays visible on day one too: a first lesson can
                 already be booked and owed. The full table is one tap away. -->
            <button type="button" class="self-pay" aria-label="התשלומים שלי: לפירוט" onclick={() => selectView('payments')}>
              <span class="self-pay-icon"><Icon name="payments" size={22} /></span>
              <span class="self-pay-text"><span class="eyebrow">{owedLabel}</span><strong>{formatAgorot(owedFigure)}</strong></span>
              <span aria-hidden="true">←</span>
            </button>
          {/if}
          <div class="self-tiles">
            <a class="tile" href={STUDENT_GAMES_PATH}><Icon name="games" size={24} /><span>משחקים</span></a>
            <button type="button" class="tile" onclick={() => selectView('ask')}><Icon name="message" size={24} /><span>שאלה</span></button>
            <a class="tile" href="/booking"><Icon name="booking" size={24} /><span>שיעור נוסף</span></a>
          </div>
        {/if}
      {/if}

      {#if activeView === 'hw'}
        <h1 class="view-title">שיעורי הבית שלי</h1>
        {#each data.nativeHomework as homework (homework.url)}
          {@const h = homework.homeworkId == null ? undefined : writtenHomework.find(x => x.id === homework.homeworkId)}
          {#if h}
            <article class="card homework-card" dir="rtl">
              <header class="homework-heading">
                <h2 class="card-title"><FormulaText text={h.task} /></h2>
                <span class="badge {hwStatus(h).cls}">{hwStatus(h).label}</span>
              </header>
              <a href={homework.url} target="_blank" rel="noopener noreferrer">פתיחת מטלה ב־Google Docs</a>
              {#if homework.forwardable}
                <p class="card-meta">כל מי שמקבל את הקישור יכול לערוך את המסמך.</p>
              {/if}
              {#if !h.graded && h.id != null}
                <button
                  type="button"
                  class="hw-submit"
                  class:is-submitted={h.submitted}
                  aria-label="{hwBusy === h.id ? 'שומר…' : h.submitted ? 'ביטול הגשה' : 'סיימתי'} — {h.task}"
                  aria-pressed={h.submitted}
                  aria-busy={hwBusy === h.id}
                  aria-disabled={hwBusy !== null}
                  onclick={() => toggleSubmitted(h)}
                >
                  <Icon name={h.submitted ? 'done' : 'check'} size={17} />
                  {hwBusy === h.id ? 'שומר…' : h.submitted ? 'ביטול הגשה' : 'סיימתי'}
                </button>
              {/if}
            </article>
          {/if}
        {/each}
        <div class="card" dir="rtl">
          <p class="progress-words" role="status" aria-atomic="true">
            {writtenSubmitted} מתוך {writtenHomework.length} מטלות בכתב הוגשו או נבדקו
          </p>
          {#if writtenHomework.length}
            <progress aria-label="הגשת מטלות בכתב" max={writtenHomework.length} value={writtenSubmitted}></progress>
            <p class="card-meta">סימון שסיימתם אינו ציון או בדיקה של המורה.</p>
          {/if}
        </div>
        {#if DATA.progress?.kind === 'skills'}
        <div class="card">
          <div class="card-title"><Icon name="progress" /> שליטה במיומנויות</div>
          {#if DATA.progress?.total}
            <div
              class="progress-outer"
              role="progressbar"
              aria-valuenow={DATA.progress.done}
              aria-valuemin="0"
              aria-valuemax={DATA.progress.total}
              aria-label={progressTitle}
            >
              <div class="progress-inner" style="width:{DATA.progress.percent}%"></div>
            </div>
            <!-- The words are the point. A bar on its own is a shape. -->
            <div class="progress-words">{progressWords}</div>
          {:else}
            <div class="card-body">{progressWords}</div>
          {/if}
          <!-- The tutor's progress note is for the parent (dashboard:
               «מוצגת להורים בלבד»), not shown to the child. -->
        </div>
        {/if}
        {#if !(DATA.homework ?? []).length}
          <div class="msg-empty">
            {isDayOne
              ? 'עוד אין שיעורי בית — הם יופיעו כאן אחרי השיעור הראשון.'
              : 'אין שיעורי בית פתוחים כרגע 🎉'}
          </div>
        {:else}
          {#if hwError}<div class="hw-error" role="alert">{hwError}</div>{/if}
          {#each writtenTasks as h, taskIndex (h.id ?? `legacy-${taskIndex}`)}
            {@const st = hwStatus(h)}
            {@const problems = homeworkProblems(h.task)}
            <article class="card homework-card" dir="rtl" aria-labelledby="homework-title-{taskIndex}">
              <header class="homework-heading">
                <h2 id="homework-title-{taskIndex}" class="card-title">מטלה {taskIndex + 1}</h2>
                <span class="badge {st.cls}">{st.label}</span>
              </header>
              {#if h.skill}<p class="card-meta">מתרגלים: {h.skill}</p>{/if}
              {#if h.assigned}<p class="card-meta">ניתן ב־{fmtDate(h.assigned)}</p>{/if}
              {#if h.due}<p class="card-meta">להגשה עד {fmtDate(h.due)}</p>{/if}
              <ol class="problems" aria-label="תרגילים במטלה {taskIndex + 1}">
                {#each problems as problem, problemIndex}
                  <li class="problem">
                    {#if problems.length > 1}<h3 class="problem-title">תרגיל {problemIndex + 1}</h3>{/if}
                    {#if problem.context}<p class="problem-text"><FormulaText text={problem.context} /></p>{/if}
                    {#if problem.data.length}
                      <p class="data-title">הנתונים</p>
                      <ul class="data-lines">
                        {#each problem.data as datum}<li class="datum"><FormulaText text={datum} /></li>{/each}
                      </ul>
                    {/if}
                    <p class="problem-text instruction"><FormulaText text={problem.instruction} /></p>
                  </li>
                {/each}
              </ol>
              {#if !h.graded && h.id != null}
                <button
                  type="button"
                  class="hw-submit"
                  class:is-submitted={h.submitted}
                  aria-label="{hwBusy === h.id ? 'שומר…' : h.submitted ? 'ביטול הגשה' : 'סיימתי'} — מטלה {taskIndex + 1}"
                  aria-pressed={h.submitted}
                  aria-busy={hwBusy === h.id}
                  aria-disabled={hwBusy !== null}
                  onclick={() => toggleSubmitted(h)}
                >
                  <Icon name={h.submitted ? 'done' : 'check'} size={17} />
                  {hwBusy === h.id ? 'שומר…' : h.submitted ? 'ביטול הגשה' : 'סיימתי'}
                </button>
              {/if}
            </article>
          {/each}
        {/if}
      {/if}

      {#if data.isSelf && activeView === 'progress'}
        <h1 class="view-title">ההתקדמות שלי</h1>
        <ProgressSection progress={DATA.progress} audience="learner" headless />
        <LessonLog lessons={DATA.lessons ?? []} audience="learner" />
      {/if}

      {#if data.isSelf && activeView === 'payments'}
        <h1 class="view-title">התשלומים שלי</h1>
        <PaymentsSection balance={DATA.balance} charges={DATA.charges ?? []} audience="learner" headless />
      {/if}

      {#if activeView === 'games'}
        <h1 class="view-title">משחקי התרגול</h1>
        <article class="card">
          <p class="card-body">משחקי התרגול שהמורה אישרה נמצאים בעמוד נפרד.</p>
          <a class="play" href={STUDENT_GAMES_PATH}><Icon name="games" size={17} /> למשחקים שלי</a>
        </article>
      {/if}

      {#if activeView === 'ask'}
        <h1 class="view-title">עזרה בלמידה</h1>
        <p class="hint">שאלו על מה שלא ברור. עוזר אוטומטי מבוסס בינה מלאכותית ויכול לטעות — הוא לא המורה.</p>
        <div id="chat" bind:this={chatEl}>
          {#each chat as m}
            <!-- MathText lays out formulas and leaves prose alone. It
                 renders text nodes only — there is no {@html} behind it —
                 so an answer is no more able to inject markup than it was
                 when this was a bare {m.text}. -->
            <div class="msg {m.cls}"><MathText text={m.text} /></div>
            {#if m.retry}
              <!-- Offered only where trying again could work, and before
                   the WhatsApp link: the cheaper remedy goes first. -->
              <button class="retry" disabled={sending} onclick={() => ask(m.retry)}>
                ↻ לנסות שוב
              </button>
            {/if}
            {#if m.wa}
              <a class="wa" target="_blank" rel="noopener" href={m.wa}><Icon name="message" size={17} /> שליחה למורה בוואטסאפ</a>
            {/if}
          {/each}
        </div>
        <div class="ask-row">
          <input
            aria-label="השאלה שלכם לעוזר"
            placeholder="מה לא הבנתם?"
            autocomplete="off"
            bind:value={question}
            onkeydown={onQKeydown}
            onfocus={() => (composing = true)}
            onblur={() => (composing = false)}
          />
          <!-- () => ask(), not `ask`: the handler is called with the
               MouseEvent, which would arrive as the question text now that
               ask() takes one. svelte-check caught it. -->
          <button class="btn" disabled={sending} onclick={() => ask()}>שליחה</button>
        </div>
        <a class="wa" target="_blank" rel="noopener" href={waLink('היי! יש לי שאלה על החומר:')}><Icon name="message" size={17} /> לשאול את המורה בוואטסאפ</a>
      {/if}

      <!-- Only for a parent viewing their child's board. A child's own
           session has no parent view to return to. -->
      {#if data.canSeeParentView && !data.isSelf}
        <div class="board-links">
          <a class="backlink" href="/app/parent?s={encodeURIComponent(code)}">→ חזרה ללוח ההורה</a>
          <a class="backlink" href="/booking"><Icon name="booking" size={17} /> הזמנת שיעור נוסף</a>
        </div>
      {/if}

    </div>
  {:else if view === 'error'}
    <div class="msg-empty">
      {activeView === 'games' ? 'לא הצלחנו לטעון את המשחקים.' : loadError}<br />
      <button class="retry" onclick={() => load()}>{activeView === 'games' ? 'לנסות שוב' : 'נסו שוב'}</button>
    </div>
  {:else}
    {#if activeView === 'games'}
      <div class="games-skeleton" aria-label="טוען משחקי תרגול" aria-busy="true">
        <div class="skeleton heading"></div>
        <div class="skeleton card-shape"></div>
        <div class="skeleton card-shape"></div>
      </div>
    {:else}
      <div class="msg-empty">טוען…</div>
    {/if}
  {/if}
</main>

<!-- Outside <main>, and outside the `view === 'app'` guard: the bar is the
     app's chrome, so it is there while the board is loading and while it is
     failing. A nav that appears only on success is one a child cannot use to
     leave a broken screen. -->
<BottomNav items={NAV_ITEMS} active={NAV_ITEMS.some(i => i.id === activeView) ? activeView : 'home'} onselect={selectView} hidden={composing} />

<style>
  .logout-error{font-size:.8125rem;color:var(--danger-text);max-width:24ch;line-height:1.5}

  .wrap:focus{outline:none}
  .student-page-heading{margin-bottom:24px}
  .student-page-heading h1{font-size:1.875rem;line-height:1.25;font-weight:700;margin-top:4px}
  .eyebrow{font-size:.8125rem;font-weight:500;color:var(--text-muted)}
  .continue-card{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--r-lg);padding:24px;margin-bottom:16px}
  .continue-card h2{font-size:1.5rem;line-height:1.4;font-weight:600;margin:8px 0}
  .continue-card>p:not(.eyebrow){font-size:.9375rem;color:var(--text-muted)}
  .continue-action{display:inline-flex;align-items:center;justify-content:center;gap:16px;background:var(--action-fill);color:var(--action-text);border:0;border-radius: var(--radius-pill);padding:12px 20px;min-height:48px;margin-top:20px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
  .next-symbol{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:var(--control-bg);flex:none;color:var(--text-muted-strong)}
  .next-label,.next-meta{display:block;color:var(--text-muted);font-size:.8125rem}
  .next strong{display:block;font-size:1rem;font-weight:600;margin-block:4px}
  .student-progress{display:flex;align-items:center;gap:12px;padding:8px 4px 24px;color:var(--text-muted-strong);font-size:.875rem}
  .self-pay{display:flex;align-items:center;gap:14px;width:100%;margin-bottom:16px;padding:16px;min-height:64px;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--r-lg);color:var(--text-primary);font:inherit;text-align:start;cursor:pointer}
  .self-pay-icon{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:var(--control-bg);flex:none;color:var(--text-muted-strong)}
  .self-pay-text{display:flex;flex-direction:column;flex:1;min-width:0}
  .self-pay-text strong{font-size:1.25rem;font-weight:600;font-variant-numeric:tabular-nums}
  .student-progress.as-link{width:100%;background:none;border:0;min-height:44px;font:inherit;text-align:start;cursor:pointer;padding-bottom:16px}
  .student-progress p{flex:1;margin:0}
  .self-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:20px}
  .tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:88px;padding:12px 8px;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--r-lg);color:var(--text-primary);font:inherit;font-size:.875rem;font-weight:600;text-decoration:none;text-align:center;cursor:pointer}
  .recent-lessons{margin-bottom:20px;border-top:1px solid var(--border)}
  .recent-lessons summary{display:flex;align-items:center;justify-content:space-between;min-height:56px;font-size:1rem;font-weight:600;list-style:revert;cursor:pointer}
  .recent-lessons summary span{color:var(--text-muted);font-size:.875rem}
  .lesson-row{padding:16px 0;border-top:1px solid var(--border)}
  .lesson-link{display:inline-flex;align-items:center;gap:8px;min-height:44px;font-size:.875rem}
  @media(max-width:600px){.wrap{padding:20px 20px calc(var(--bottom-nav-height,80px) + max(12px,env(safe-area-inset-bottom)) + 24px)}.continue-card{padding:20px}.continue-action{width:100%}}

  /* The child's own submission control. Deliberately quieter than the game
     button: pressing it is a claim, not an activity. */
  .hw-submit {
    display: inline-flex; align-items: center; gap: 6px;
    margin-top: 8px; padding: 8px 14px; min-height: 44px;
    border: 1.5px solid var(--border-strong); border-radius: var(--radius-pill);
    background: var(--bg-surface); color: var(--text-primary);
    font-family: inherit; font-size: 0.9rem; cursor: pointer;
  }
  .hw-submit:hover:not(:disabled) { border-color: var(--brand-ink, currentColor); }
  .hw-submit:disabled { opacity: .6; cursor: default; }
  .hw-submit.is-submitted { background: var(--bg-subtle, transparent); }
  .hw-error {
    margin-bottom: 10px; padding: 8px 12px;
    border-inline-start: 3px solid var(--coral, currentColor);
    font-size: 0.9rem;
  }

  /* Bottom padding clears the fixed nav (56px bar + whatever the device
     reserves for its home indicator) so the last card is never trapped
     underneath it. */
  .wrap { max-width:var(--content-width);margin:0 auto;padding:24px;padding-bottom:calc(var(--bottom-nav-height,80px) + max(12px,env(safe-area-inset-bottom)) + 24px); }
  /* Three columns rather than an absolutely-positioned button: the brand
     stays exactly centred whatever the label's width, and the button can
     never sit on top of the logo on a narrow phone — which is the device
     this board is opened on most. The empty first column is what balances
     the third. */
  /* An app bar rather than a centred logo: on a screen a child reaches from
     a WhatsApp link, who they are signed in as matters more than the mark,
     and the greeting no longer has to repeat one line below. */
  .app-bar { display:flex;align-items:center;justify-content:space-between;gap:12px;min-block-size:44px;margin-bottom:24px; }
  .who { display: flex; align-items: center; gap: .55rem; min-width: 0; }
  .who-avatar {
    inline-size: 34px; block-size: 34px; border-radius: 50%;
    background: var(--accent-dim); display: flex; align-items: center;
    justify-content: center; font-size: 1.05rem; flex: none;
  }
  .who-name { font-weight:600;font-size:.9375rem;color:var(--text-primary);overflow-wrap:anywhere; }

  .sign-out {
    grid-column: 3; justify-self: end;
    font-family: inherit; font-size: 0.82rem; font-weight: 700;
    color: var(--text-muted); background: none; border: 1px solid var(--border);
    border-radius: var(--radius-pill); padding: 6px 16px; cursor: pointer;
    /* 44px, because this page is used on a phone more than anything else. */
    min-height: 44px;
    transition: color 0.2s, border-color 0.2s;
  }
  .sign-out:hover { color: var(--accent); border-color: var(--accent-soft); }
  .sign-out:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  /* ── Header ─────────────────────────────── */
  /* The next lesson is what a child opens this board to find out, so it
     leads the home view and carries the accent on its own. */
  .next { display:flex;align-items:center;gap:14px;background:var(--bg-card);color:var(--text-primary);border:1px solid var(--border);border-radius:var(--r-lg);padding:20px;margin-bottom:20px; }

  /* ── Stats ──────────────────────────────── */

  /* ── Tabs ───────────────────────────────── */
  .view-title { font-size:1.75rem;line-height:1.3;font-weight:700;margin:0 0 24px;color:var(--text-primary); }


  /* ── Cards ──────────────────────────────── */
  .card { background:var(--bg-card);border:1px solid var(--border);border-radius:var(--r-lg);padding:20px;margin-bottom:12px; }
  .card-title { font-weight:600;font-size:1rem;margin-bottom:6px; }
  .card-meta { font-size: .8rem; color: var(--text-muted); }
  .card-body { font-size:.9375rem;color:var(--text-muted-strong);line-height:1.7;margin-top:8px; }
  .homework-card { margin-block: 1.25rem; min-inline-size: 0; overflow-wrap: anywhere; }
  .homework-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem; }
  .homework-card .badge { white-space: normal; min-inline-size: 0; max-inline-size: 100%; flex-shrink: 1; }
  .homework-card .card-meta { margin-block: .35rem; }
  .problems { list-style: none; padding: 0; margin-block: 1rem; }
  .problem + .problem { margin-block-start: 1.25rem; padding-block-start: 1.25rem; border-block-start: 1px solid var(--border); }
  .problem-title, .data-title { font-size: 1rem; font-weight: 700; margin-block: .75rem; }
  .problem-text, .datum { font-size: 1rem; line-height: 1.8; white-space: pre-wrap; }
  .problem-text { margin-block: .75rem; }
  .data-lines { padding-inline-start: 1.25rem; }
  .datum + .datum { margin-block-start: .75rem; }
  .instruction { font-weight: 700; }
  /* Keep RTL/LTR isolation, but allow very long formulas to reflow at zoom. */
  .homework-card :global(bdi) { white-space: normal; overflow-wrap: anywhere; }
  progress { display: block; inline-size: 100%; accent-color: var(--accent); margin-block: .75rem; }
  .hw-submit:focus-visible, .homework-card .play:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .hw-submit[aria-disabled="true"] { opacity: .6; cursor: wait; }
  .badge { font-size: .72rem; font-weight: 700; border-radius: var(--radius-pill); padding: 3px 11px; white-space: nowrap; flex-shrink: 0; }
  .badge.done { background: var(--accent3-dim); color: var(--accent3-strong); }
  .badge.open { background: var(--accent2-dim); color: var(--accent2-strong); }
  .badge.late { background: var(--danger-bg); color: var(--danger-text); }
  .play { display:inline-flex;align-items:center;gap:8px;margin-top:12px;background:var(--action-fill);color:var(--action-text);text-decoration:none;border-radius: var(--radius-pill);padding:10px 16px;min-height:44px;font-weight:600;font-size:.9375rem; }
  .claim-btn { border:0;cursor:pointer;margin-inline-start:8px; }
  .claim-btn:disabled { opacity:.6; }
  .play:hover { opacity: .9; }
  .progress-words { font-size: .9rem; color: var(--text-secondary, inherit); margin-bottom: .2rem; }
  .progress-outer { height: 10px; background: var(--border); border-radius: 5px; overflow: hidden; margin: .6rem 0 .3rem; }
  .progress-inner { height:100%;border-radius:5px;background:var(--action-fill);transition:width var(--motion-normal); }

  /* ── Ask panel ──────────────────────────── */
  #chat { max-height: 420px; overflow-y: auto; margin-bottom: .7rem; }
  .msg { border-radius: 14px; padding: .75rem 1rem; margin-bottom: .55rem; font-size: .94rem; line-height: 1.65; white-space: pre-wrap; }
  .msg.me { background: var(--action-fill); color: #fff; margin-right: 2.2rem; }
  .msg.bot { background: var(--bg-card); border: 1.5px solid var(--border); margin-left: 2.2rem; }
  .msg.sys { background: var(--accent2-dim); border: 1.5px solid var(--accent2-strong); color: var(--text-primary); font-size: .88rem; }
  /* Same size and shape as the WhatsApp link it sits beside, so the two
     remedies read as a pair rather than one being an afterthought. */
  .retry {
    display: inline-flex; align-items: center; gap: 6px;
    min-height: 44px; padding: .5rem .9rem; margin-top: .4rem;
    font-family: inherit; font-size: .9rem; font-weight: 700;
    color: var(--accent); background: var(--bg-card);
    border: 1px solid var(--border); border-radius: var(--radius-pill); cursor: pointer;
  }
  .retry:disabled { opacity: .55; cursor: default; }

  .ask-row { display: flex; gap: .5rem; }
  input {
    /* min-width: 0 is load-bearing, not tidying. A flex item defaults to
       min-width: auto, so this input refused to shrink below its content
       width; the send button beside it sets flex-shrink: 0, so the row
       stayed wider than the screen and the BUTTON was pushed off the edge.
       Measured at 320px: 11px of it outside the viewport, and the page
       scrolled sideways. Worst exactly when it matters — the keyboard is
       open and the child is reaching for send. */
    flex: 1; min-width: 0;
    font-family: inherit; font-size: 1rem; padding: .75rem .9rem; min-height: 48px;
    border: 2px solid var(--border); border-radius: 14px; background: var(--bg-card); color: var(--text-primary);
  }
  input:focus { outline: none; border-color: var(--accent); }
  .btn { background:var(--action-fill);color:var(--action-text);font-family:inherit;font-weight:600;font-size:1rem;border:0;border-radius: var(--radius-pill);padding:12px 20px;min-height:48px;cursor:pointer;flex-shrink:0; }
  .btn:disabled { opacity: .55; cursor: default; }
  .wa { display:flex;align-items:center;justify-content:center;gap:8px;margin-top:16px;background:transparent;color:var(--whatsapp-strong);text-decoration:none;border:1px solid var(--border);border-radius: var(--radius-pill);padding:12px;min-height:48px;font-weight:600; }
  .hint { color:var(--text-muted);font-size:.875rem;margin:0 0 24px;line-height:1.7; }
  .msg-empty { text-align: center; color: var(--text-muted); padding: 2rem 1rem; font-size: .92rem; }
  .games-skeleton { display: grid; gap: 12px; padding: 16px; }
  .skeleton { background: var(--border); border-radius: 12px; opacity: .7; }
  .skeleton.heading { width: 45%; height: 24px; }
  .skeleton.card-shape { height: 112px; }

  .retry {
    margin-top: 12px; background: var(--action-fill); color: #fff; border: 0;
    padding: 11px 30px; min-height: 44px; border-radius: var(--radius-pill);
    font-family: inherit; font-weight: 700; font-size: 1rem; cursor: pointer;
  }

  /* ── Day one ────────────────────────────── */
  .dayone { background:var(--bg-card);border:1px solid var(--border);border-radius:var(--r-lg);padding:20px;margin-bottom:20px;text-align:start; }

  .dayone-title { font-weight: 700; font-size: 1.02rem; margin-top: .3rem; }
  .dayone-sub { font-size: .89rem; color: var(--text-muted-strong); line-height: 1.65; margin-top: .3rem; }

  .board-links {
    display: flex; flex-wrap: wrap; gap: 0 1.4rem;
    justify-content: center; align-items: center;
  }
  .backlink {
    /* 44px, like every other control a child taps. These were 36 and 37px
       — small enough to miss on a phone, and they are the two links that
       lead OUT of a dead end (back to the parent board, or booking another
       lesson), so missing them is the worst moment to be fumbling. */
    display: inline-flex; align-items: center; min-height: 44px;
    margin-top: 1rem; font-size: .85rem;
    font-weight: 700; color: var(--accent); text-decoration: none;
    padding: .5rem .2rem;
  }
</style>
