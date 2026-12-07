'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { HEARD_DETAIL_MAX, HEARD_FROM_OPTIONS } from '../../../src/lib/marketing-labels';
import { cardClass, fieldClass } from './booking-shell';

/** "איך שמעתם עלינו?", in the booking form and on a first confirmation screen. */
export function HeardFromFields({ value, detail, disabled, onChange }: {
  value: string; detail: string; disabled: boolean; onChange: (heardFrom: string, detail: string) => void;
}) {
  return <>
    <div className="grid gap-1">
      <label htmlFor="inp-heard-from" className="font-semibold">איך שמעתם עלינו? <span className="font-normal text-muted-foreground">(לא חובה)</span></label>
      <select id="inp-heard-from" value={value} className={fieldClass} disabled={disabled} onChange={event => {
        const next = event.currentTarget.value;
        onChange(next, next === 'other' ? detail : '');
      }}>
        <option value="">בחרו…</option>
        {HEARD_FROM_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
    {value === 'other' && (
      <div className="grid gap-1">
        <label htmlFor="inp-heard-detail" className="font-semibold">ספרו בקצרה <span className="font-normal text-muted-foreground">(לא חובה)</span></label>
        <input id="inp-heard-detail" type="text" dir="auto" maxLength={HEARD_DETAIL_MAX}
          value={detail} className={fieldClass} disabled={disabled} onChange={event => onChange(value, event.currentTarget.value)} />
        <p className="text-sm text-muted-foreground">הטקסט נשמר להזמנה הזאת בלבד.</p>
      </div>
    )}
  </>;
}

/** Shown only after the booking that opened a family's account. */
export function SourceQuestion() {
  const [heardFrom, setHeardFrom] = useState('');
  const [detail, setDetail] = useState('');
  const [state, setState] = useState<'open' | 'saving' | 'saved' | 'failed'>('open');

  async function save(event: FormEvent) {
    event.preventDefault();
    setState('saving');
    try {
      const response = await fetch('/api/family/source', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ heardFrom, heardDetail: detail }),
      });
      // 409: another tab already answered, which is just as saved.
      setState(response.ok || response.status === 409 ? 'saved' : 'failed');
    } catch {
      setState('failed');
    }
  }

  if (state === 'saved') return <p role="status" className={cardClass}>תודה, רשמנו.</p>;
  return (
    <form onSubmit={save} className={`grid gap-3 ${cardClass}`}>
      <HeardFromFields value={heardFrom} detail={detail} disabled={state === 'saving'} onChange={(value, text) => {
        setHeardFrom(value);
        setDetail(text);
      }} />
      {state === 'failed' && <p role="alert" className="text-destructive">לא הצלחנו לשמור. נסו שוב.</p>}
      <Button type="submit" variant="outline" className="min-h-11 justify-self-start" disabled={!heardFrom || state === 'saving'}>{state === 'saving' ? 'שומרים…' : 'שליחה'}</Button>
    </form>
  );
}
