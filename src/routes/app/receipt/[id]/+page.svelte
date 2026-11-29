<script lang="ts">
  /**
   * A payment confirmation ("אישור תשלום") for one paid charge. An internal
   * record of money received, not a tax invoice: the tax receipt is a
   * separate document issued on request, once a payment provider is chosen.
   *
   * Guarded in +page.server.ts. The page prints on its own: @media print
   * drops the controls, so a parent can save it as PDF or print it.
   */
  import { formatAgorot } from '$lib/plans.ts';
  import { BUSINESS_NAME, formatDateHe, paidDateHe } from '$lib/family-format.ts';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const lessonKind = $derived(
    data.lessonMinutes ? `${data.lessonKind} · ${data.lessonMinutes} דקות` : data.lessonKind,
  );
</script>

<svelte:head>
  <title>אישור תשלום {data.confirmation} · {BUSINESS_NAME}</title>
</svelte:head>

<main class="receipt">
  <header class="receipt-head">
    <p class="receipt-brand">{BUSINESS_NAME}</p>
    <h1>אישור תשלום</h1>
    <p class="receipt-number">מספר אישור: <span dir="ltr">{data.confirmation}</span></p>
  </header>

  <dl class="receipt-rows">
    <div><dt>משלם/ת</dt><dd>{data.payerName}</dd></div>
    <div><dt>תלמיד/ה</dt><dd>{data.studentName}</dd></div>
    <div><dt>תאריך השיעור</dt><dd>{formatDateHe(data.lessonDate)}</dd></div>
    <div><dt>סוג שיעור</dt><dd>{lessonKind}</dd></div>
    <div><dt>סכום ששולם</dt><dd class="amount">{formatAgorot(data.amountAgorot)}</dd></div>
    <div><dt>תאריך התשלום</dt><dd>{paidDateHe(data.paidAt)}</dd></div>
  </dl>

  <p class="receipt-note">מסמך זה אינו חשבונית מס. אסמכתא על התשלום לפי דין תינתן לבקשתכם, כמפורט בתנאי השימוש.</p>

  <button type="button" class="print-btn no-print" onclick={() => window.print()}>הדפסה</button>
</main>

<style>
  .receipt {
    max-width: 640px; margin: 24px auto; padding: 32px 28px;
    background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--r-lg);
    color: var(--text-primary); direction: rtl;
  }
  .receipt-head { text-align: center; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 20px; }
  .receipt-brand { margin: 0; font-size: .9375rem; font-weight: 600; color: var(--text-muted); }
  h1 { margin: 6px 0 8px; font-size: 1.5rem; font-weight: 700; }
  .receipt-number { margin: 0; font-size: .9375rem; color: var(--text-muted); }
  .receipt-rows { margin: 0; display: grid; gap: 0; }
  .receipt-rows > div { display: flex; justify-content: space-between; gap: 16px; padding: 12px 0; border-bottom: 1px solid var(--border); }
  .receipt-rows dt { color: var(--text-muted); font-weight: 500; }
  .receipt-rows dd { margin: 0; font-weight: 600; text-align: start; }
  .receipt-rows .amount { font-size: 1.25rem; font-variant-numeric: tabular-nums; }
  .receipt-note { margin: 20px 0 0; font-size: .875rem; color: var(--text-muted); }
  .print-btn {
    margin-top: 20px; min-height: 44px; padding: 0 20px; border-radius: var(--radius-pill);
    background: var(--action-fill); color: #fff; border: 0; font-weight: 700; font-size: 1rem; cursor: pointer;
  }

  @media print {
    .no-print { display: none !important; }
    .receipt { max-width: none; margin: 0; padding: 0; background: #fff; border: 0; border-radius: 0; color: #000; }
    .receipt-note, .receipt-number, .receipt-brand, .receipt-rows dt { color: #000; }
  }
</style>
