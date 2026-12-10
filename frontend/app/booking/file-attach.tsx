'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Check, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  BOOKING_FILE_ACCEPT, BOOKING_FILE_MESSAGES, BOOKING_FILES, formatFileSize,
  type BookingFileRefusal,
} from '../../../src/lib/booking-files';

type Attached =
  | { key: number; name: string; size: number; state: 'uploading' }
  | { key: number; name: string; size: number; state: 'done'; token: string };

const STATUS_REFUSAL: Record<number, BookingFileRefusal> = { 413: 'size', 415: 'type', 429: 'rate', 503: 'full' };

async function refusalFor(response: Response): Promise<string> {
  const reply = await response.json().catch(() => null) as { error?: unknown } | null;
  if (typeof reply?.error === 'string') return reply.error;
  return BOOKING_FILE_MESSAGES[STATUS_REFUSAL[response.status] ?? 'unavailable'];
}

/** A receipt that survives a trip to Google and back: what the form needs to show the file and send it. */
export interface SavedAttachment { name: string; size: number; token: string }

export type Attachments = ReturnType<typeof useAttachments>;

/**
 * The files attached to the booking in progress. Held by BookingFlow, not by
 * the control: the sheet that shows the control unmounts when a slot is taken
 * (TUTOR_BUSY closes it) and the form remounts when the child changes, and
 * either would otherwise throw away files the family has already uploaded and
 * leave it to upload them again against the per-client limit.
 *
 * Files belong to the booking, not to a child: a booking claims them for
 * whichever student it ends up for, and the list is on the pane the family
 * sends from, so what is attached is in view when it presses the button. They
 * are therefore kept across a slot change and across a change of child, and
 * dropped only when the family removes them or the booking is made.
 *
 * An attachment is optional, so it can never trap the family: every upload has
 * its own AbortController, the remove button cancels one that is still
 * running, a file cancelled while it waits its turn is never sent, and an
 * upload that takes longer than `uploadTimeoutMs` is stopped with a message.
 */
export function useAttachments() {
  const [files, setFiles] = useState<Attached[]>([]);
  const [problem, setProblem] = useState('');
  const next = useRef(0);
  /** Keys of files still wanted; an upload in flight also has its controller here. */
  const live = useRef(new Map<number, AbortController | null>());
  const busy = files.some(file => file.state === 'uploading');
  const full = files.length >= BOOKING_FILES.maxFiles;

  // The form going away takes its uploads with it.
  useEffect(() => {
    const pending = live.current;
    return () => { for (const controller of pending.values()) controller?.abort(); pending.clear(); };
  }, []);

  async function upload(file: File, key: number) {
    const form = new FormData();
    form.set(BOOKING_FILES.fieldName, file);
    const controller = new AbortController();
    live.current.set(key, controller);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, BOOKING_FILES.uploadTimeoutMs);
    try {
      const response = await fetch('/api/book/files', { method: 'POST', body: form, signal: controller.signal });
      if (!response.ok) throw new Error(await refusalFor(response));
      const reply = await response.json() as { token: string; name: string; size: number };
      if (!live.current.has(key)) return;
      setFiles(current => current.map(item => item.key === key ? { key, name: reply.name, size: reply.size, state: 'done', token: reply.token } : item));
    } catch (error) {
      // Cancelled by the family: the file is already off the list, and there is nothing to report.
      if (!live.current.has(key)) return;
      live.current.delete(key);
      setFiles(current => current.filter(item => item.key !== key));
      const message = timedOut ? BOOKING_FILE_MESSAGES.timeout
        : error instanceof Error && error.message && error.name !== 'AbortError' ? error.message : BOOKING_FILE_MESSAGES.unavailable;
      setProblem(`${file.name}: ${message}`);
    } finally {
      clearTimeout(timer);
      if (live.current.get(key) === controller) live.current.set(key, null);
    }
  }

  function add(chosen: File[]) {
    if (!chosen.length) return;
    setProblem('');
    const room = BOOKING_FILES.maxFiles - files.length;
    const accepted: Array<{ file: File; key: number }> = [];
    let refused = '';
    for (const file of chosen) {
      if (accepted.length >= room) { refused ||= BOOKING_FILE_MESSAGES.count; continue; }
      if (file.size === 0) { refused ||= `${file.name}: ${BOOKING_FILE_MESSAGES.empty}`; continue; }
      if (file.size > BOOKING_FILES.maxBytes) { refused ||= `${file.name}: ${BOOKING_FILE_MESSAGES.size}`; continue; }
      accepted.push({ file, key: next.current++ });
    }
    if (refused) setProblem(refused);
    if (!accepted.length) return;
    for (const { key } of accepted) live.current.set(key, null);
    setFiles(current => [...current, ...accepted.map(({ file, key }) => ({ key, name: file.name, size: file.size, state: 'uploading' as const }))]);
    // One at a time: a phone on a slow connection should not open three uploads at once.
    // A file cancelled while it waits its turn is no longer wanted, and is skipped.
    void (async () => { for (const { file, key } of accepted) if (live.current.has(key)) await upload(file, key); })();
  }

  /** Takes a file off the booking; one still uploading is cancelled. */
  function remove(key: number) {
    const controller = live.current.get(key);
    live.current.delete(key);
    controller?.abort();
    setFiles(current => current.filter(item => item.key !== key));
    setProblem('');
  }

  /** The receipts of the files that finished: all a trip to Google needs to keep. */
  function saved(): SavedAttachment[] {
    return files.flatMap(file => file.state === 'done' ? [{ name: file.name, size: file.size, token: file.token }] : []);
  }

  /** Put back receipts that came through a trip to Google. The server checks every one again when the booking is sent. */
  function restore(list: unknown) {
    if (!Array.isArray(list)) return;
    const valid = list.filter((item): item is SavedAttachment => !!item && typeof item === 'object'
      && typeof item.name === 'string' && item.name.length <= 255
      && typeof item.token === 'string' && item.token.length <= 2048
      && Number.isSafeInteger(item.size) && item.size > 0).slice(0, BOOKING_FILES.maxFiles);
    setFiles(valid.map(item => ({ key: next.current++, name: item.name, size: item.size, state: 'done' as const, token: item.token })));
  }

  return { files, problem, busy, full, add, remove, saved, restore };
}

/**
 * The control for attaching files. Each file uploads as soon as it is chosen;
 * the form carries only the signed receipts (hidden `intake_file_tokens`
 * inputs). The server decides what is accepted; the checks here only save a trip.
 */
export function FileAttach({ disabled, attachments }: { disabled: boolean; attachments: Attachments }) {
  const { files, problem, full, add, remove } = attachments;
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  function choose(list: FileList | null) {
    const chosen = [...list ?? []];
    if (input.current) input.current.value = '';
    add(chosen);
  }

  return (
    <div role="group" aria-labelledby={`${id}-label`} className="grid gap-2">
      <span id={`${id}-label`}>קבצים לשיעור <span className="text-muted-foreground">(לא חובה)</span></span>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={disabled || full} aria-describedby={`${id}-hint`} onClick={() => input.current?.click()}>
          <Paperclip aria-hidden="true" /> צירוף קבצים
        </Button>
        <input ref={input} id={`${id}-input`} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true"
          accept={BOOKING_FILE_ACCEPT} disabled={disabled} onChange={event => choose(event.currentTarget.files)} />
      </div>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {full
          ? `צירפתם ${BOOKING_FILES.maxFiles} קבצים, וזה המקסימום.`
          : `עד ${BOOKING_FILES.maxFiles} קבצים, עד 10 MB לכל קובץ: PDF, תמונה או Word. אל תשלחו מסמכים אישיים של אחרים, כמו תעודת זהות.`}
      </p>
      {problem && <p role="alert" dir="auto" className="text-sm text-destructive">{problem}</p>}
      {files.length > 0 && (
        <ul aria-label="הקבצים שצורפו" className="grid gap-2">
          {files.map(file => (
            <li key={file.key} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-2 ps-3">
              <span className="grid min-w-0">
                <bdi dir="auto" className="truncate text-sm font-semibold">{file.name}</bdi>
                <span className="text-xs text-muted-foreground">
                  {file.state === 'uploading'
                    ? <span role="status">מעלים את הקובץ…</span>
                    : <span className="inline-flex items-center gap-1"><Check aria-hidden="true" className="size-3" /> צורף · <bdi>{formatFileSize(file.size)}</bdi></span>}
                </span>
              </span>
              <Button type="button" variant="ghost" disabled={disabled}
                aria-label={file.state === 'uploading' ? `ביטול ההעלאה של הקובץ ${file.name}` : `הסרת הקובץ ${file.name}`}
                onClick={() => remove(file.key)}>
                {file.state === 'uploading' ? 'ביטול' : 'הסרה'}
              </Button>
              {file.state === 'done' && <input type="hidden" name={BOOKING_FILES.tokensField} value={file.token} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
