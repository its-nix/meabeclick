'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export function QuizApprovalAction({ id, version, hash, action }: {
  id: string; version: number; hash: string; action: 'approve' | 'revoke';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const locked = useRef(false);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const approving = action === 'approve';
  const label = approving ? 'אישור הגרסה' : 'ביטול האישור';
  const retryLabel = approving ? 'לא הצלחנו לאשר את הגרסה.' : 'לא הצלחנו לבטל את האישור.';

  async function apply() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/quiz-tree-approvals/${encodeURIComponent(id)}/${version}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, hash }),
      });
      if (response.status === 409 || response.status === 404) {
        setError(`${retryLabel} פתחו את הגרסה מחדש כדי לבדוק את הפרטים.`);
        return;
      }
      if (!response.ok) throw new Error();
      dialog.current?.close();
      setApplied(true);
      router.refresh();
    } catch {
      setError(`${retryLabel} אפשר לנסות שוב.`);
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }

  return <>
    {applied ? <p role="status">{approving ? 'הגרסה אושרה.' : 'האישור בוטל.'}</p> : (
      <Button variant={approving ? 'default' : 'outline'} type="button" onClick={() => { setError(''); dialog.current?.showModal(); }}>{label}</Button>
    )}
    <dialog ref={dialog} aria-labelledby="quiz-approval-confirmation" onCancel={event => { if (busy) event.preventDefault(); }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-border bg-card p-5 text-foreground shadow-paper backdrop:bg-black/50">
      <h2 id="quiz-approval-confirmation" className="text-xl font-bold">
        {approving ? 'לאשר את גרסה' : 'לבטל את האישור לגרסה'} <bdi>{version}</bdi>?
      </h2>
      <p className="my-2 text-muted-foreground">
        {approving ? 'האישור חל על טביעת האצבע שמופיעה בעמוד. אם תבטלו את האישור בהמשך, לא יהיה אפשר לאשר את הגרסה הזאת שוב.' : 'אחרי הביטול אי אפשר לאשר את הגרסה שוב. משפחות שכבר התחילו ימשיכו באותה גרסה. אם יש גרסה קודמת שעדיין מאושרת, היא תחזור לשימוש.'}
      </p>
      {error && <p role="alert" className="mb-2 text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" autoFocus variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>חזרה לגרסה</Button>
        <Button type="button" variant={approving ? 'default' : 'destructive'} disabled={busy} onClick={() => void apply()}>
          {busy ? 'שומרים את השינוי…' : label}
        </Button>
      </div>
    </dialog>
  </>;
}
